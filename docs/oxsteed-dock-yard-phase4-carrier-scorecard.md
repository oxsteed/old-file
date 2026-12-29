# Dock & Yard Phase 4: scoped aggregate carrier observation evidence (staged)

The Phase 4 roadmap includes carrier scorecards, PO/ASN validation and REST/webhook integrations. This slice implements only a bounded **read-only observation cohort**. It is not a performance grade, on-time rate, no-show rate, detention amount, carrier ranking, service guarantee, driver identity, warehouse operating authority or ERP integration.

## Scope and reporting contract

The staged SQL package adds a default-false `dock_gate_grants.can_read_scorecard` entitlement to the existing gate operator grant. It requires current operator membership, country, active exact custody and physical warehouse, and an explicitly active carrier grant in that same custody/warehouse. The carrier scope is a single grant, not a global account score or customer-visible cross-warehouse profile. A separate read-only LOGIN must have ONLY EXECUTE on the reviewed routine, no table, column, sequence, other Dock/WMS routine, ownership, grant option or broad role permissions. No real roles, schema or runtime pools are provisioned.

The unmounted routine `dock_carrier_scorecard(actor,region,access_id,partner,from_day,until_day)` requires a dedicated fresh `REPEATABLE READ READ ONLY` transaction with the reviewed trusted search path (no other app work in the transaction). Start date is inclusive and end date exclusive in UTC; at most 31 days and 2,000 staff-observed arrivals per cohort. End date cannot exceed tomorrow UTC; today's cohort may be partial. An oversized cohort fails closed, not silently truncated. Historical arrivals must retain the exact active booking/placement and immutable original carrier/custody/warehouse lineage. The routine validates recorded stage order, actual door projection and yard clearance rather than interpreting scheduled slots, estimated times or a self-submitted request as physical evidence.

Returned fields are aggregates only, never actor, carrier, driver, vehicle, individual appointment/arrival or customer identifiers:

* Count of staff-attested arrival observations in the window.
* Count with observed at-door, service completion and departure (later observations for the same cohort can occur after its UTC date window).
* Count **without a departure observation**: not observed present, late, missing or stranded.
* Total observed dwell seconds and exact sample count from arrival to actual departure only; null total for zero observations. Total service seconds and sample count from observed service start to actual completion only. The SQL returns exact decimal strings, no inferred timing or duplicate visits.
* On-time, no-show and detention fields are always null. Those require explicit policy, grace period, denominator and correction/reconciliation. Booked-but-unarrived, cancelled, driver credential requests and other carrier grants are excluded from this arrival cohort.

The statement timestamp labels the read, not a measurement freshness guarantee for an older client snapshot. Future application composition must run exactly one report call in a dedicated fresh read-only snapshot; ready proof and role ACL recheck remain explicit activation requirements.

## Deferred, independent work

Native synthetic proof requires the intended read-only restricted login and its existing WMS unrelated PUBLIC routine prerequisite audited before activation. A future exact live ACL/caller audit, reviewed owner/role provisioner, restore/reconciliation, secure authenticated API/role proof, retention, sensible minimum-sample reporting and operator UX are all separate. The staged SQL appears only in the isolated test runner; no migration runner, runtime entrypoint, route, flag, provider, worker, stock, PO, settlement or external communication changes.

PO/ASN validation cannot yet be elevated to authority because the integration boundary needs authenticated canonical PO/ASN identity, version/current state, exact custody and facility mapping, explicit allowed caller, replay semantics and no implicit receive/release. Webhook delivery needs durable event identity/outbox, receiver consent, verified destination and key custody, bounded retry/dedupe, redaction and authenticated responses. No external endpoint or provider call is added.

## Acceptance plan

`scripts/test-wms-foundation.sh --dock-scorecard` creates a fresh disposable local socket-only PostgreSQL cluster, loads prior reviewed scheduling/gate/operations/yard packages plus the new staged scorecard, and tests actual dedicated restricted LOGIN rights, default-false grants, isolation, bounded date/transaction contract, exact observed dwell/service totals, unobserved schedule exclusion, scope and permission revocation, actual claim corruption fails closed, zero inventory/outbox/billing/order side effects. The protected CI step is additive. Native execution remains pending for the frozen candidate; no production readiness claim.
