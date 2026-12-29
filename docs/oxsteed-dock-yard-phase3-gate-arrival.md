# Dock & Yard Phase 3: gate arrival audit groundwork

This increment is built on the frozen Phase 2 read-only floor display. It adds a **staff-attested arrival observation** for a previously booked appointment, not a driver identity verification, physical door assignment, receiving approval, shipment release or payment instruction. All SQL is staged; no migration-runner entry, production route, launch flag, runtime login, production entitlement, notification or external provider access is introduced.

## Access and identity

The staged router factory only composes the arrival endpoint when its caller explicitly passes `{includeGate:true}`; its default remains false. A future approved mount must not expose the endpoint through carrier or public/kiosk paths. The ordinary operator capability, current country, non-impersonation, explicit Dock operator grant, live WMS assignment and live warehouse custody remain necessary. A separate `dock_gate_grants` record is required and defaults inactive. The provisioner cannot create that entitlement for a carrier grant. Revoking either the gate entitlement or WMS/Dock assignment denies even previously recorded request replays.

`POST /api/logistics/dock-scheduling/operator/:grantId/arrival` has exactly three UUID fields:

- `requestId`: the retry identity for the selected gate grant.
- `appointmentId`: the scheduled appointment in that warehouse and custody.
- `expected`: the exact current immutable placement event, not a caller-supplied door or time.

The new observation requires a current, noncancelled appointment and an active booked carrier scope. It can be early or late on the appointment's warehouse-local civil day. It refuses an appointment for another day rather than rewriting history or inventing a tolerance. The database samples its own clock after acquiring the warehouse and relevant authorization locks. Request payloads cannot provide driver names, phone numbers, notes, vehicle or seal identifiers, time, location, commercial amount or arbitrary JSON.

## Traceability, concurrency and separation

The arrival row stores the authenticated gate actor, gate grant, request identity, booked carrier grant, exact placement event, appointment ID, physical warehouse, custody and server observation time. These are necessary operational identifiers for immutable audit; no direct driver details are stored. Composite foreign keys bind the identities to the correct custody and booked placement. The ledger allows one observation per appointment, and one request key per gate grant. Identical authorized retries return the original event and timestamp; a changed request or distinct request for an already-observed appointment conflicts. The latter does not silently replace the original actor. The observation cannot be updated or deleted through any runtime path.

Both Phase 1 booking changes and this gate command acquire the same physical warehouse transaction lock and require READ COMMITTED. A successor-event guard refuses cancellation, reassignment or rescheduling after arrival, even if the reservation starts later. If cancellation or movement wins the race first, the gate command cannot attest the old placement. A retry after a rolled-back insertion is safe. Staff authorization and booked carrier partnership are rechecked under locks.

The active scheduling projection remains untouched. The arrival does not claim that a truck occupies a door; it **does not** receive stock, mutate an ASN, allocate or ship inventory, issue a bill, release a payment, or write a WMS movement/outbox charge. No existing financial or warehouse activation gates are bypassed.

The application-role shape for a future reviewed installation is EXECUTE on the single `dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid)` routine under a restricted inaccessible schema owner. All new routines revoke PUBLIC execution and have pinned trusted search paths; direct reads/writes to either gate table are not granted. Actual staged schema ownership, grants, key lifecycle, retention/erasure and access provisioning need review before a production rollout.

## Next operational evidence and floor connection

This is only the manual gate attestation foundation. It does not authenticate a driver through a QR code, magic link or kiosk; a separate short-lived scoped credential and replay/rate-limit design must precede those surfaces. There is no gate-screen UI, because the Phase 1 schedule must first consume arrival evidence to remove cancellation/reassignment controls after an observation; the server already fences those actions. No correction, repeated check-in, vehicle/yard slot allocation, at-door/in-progress/loading/departure state, BOL signature or no-show transition is implemented.

A later read-only operator-scoped Phase 2 floor projection can join an authorized appointment to its exact immutable arrival placement, returning only an evidence label and `recordedAt`, without exposing actor, carrier, or driver identifiers on signage. The present Phase 2 floor screen remains truthful about its reserved windows only. An observation is not an independently verified vehicle presence sensor or actual start of unloading. On-time percentages need an agreed versioned grace/early-arrival policy and denominator; dwell/detention requires explicit departure or relevant service start/end evidence, not the scheduled end. Notifications must be driven by committed scoped events through a reviewed consent/outbox path; no SMS/email or real charges are sent by this slice.

## Acceptance

Protected native CI now includes the additional gate suite. The harness creates its own disposable socket-only PostgreSQL database, stage schemas, restricted synthetic roles and synthetic users. Never use a production database. Run:

```sh
scripts/test-wms-foundation.sh --dock-gate
scripts/test-wms-foundation.sh --dock
```

Native tests cover explicit entitlement, role and country checks, wrong tenant/custody/facility, stale or cancelled placement, revoked carrier and gate permissions, current local day, duplicate requests and competing actor, database time, immutable ledger, concurrent arrival vs cancellation, rollback/retry, direct table refusal, deliberate router gate composition, and the absence of inventory, shipment, outbox or billing effects. No browser or production activation is claimed for the gate route.
