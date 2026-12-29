# D02: one-Station local pickup — synthetic evidence, not release authority

Based on the reviewed depot/movement source stage. Socket-only native PostgreSQL
fixture at `server/staging/parcel-local-pickup`; no runtime imports, mounted UI,
migration, production ACL, provider, notification, dispatch, escrow or funds.
D02 stays partially staged, not operationally accepted.

## Actual integration boundary

`server/services/oxsteedLogisticsService.js` currently calculates the parcel
quote from origin and destination station distance; its main transition graph
allows `dropped_off -> in_transit/exception/returned`, not direct local pickup.
`deliverInTransaction` permits destination/driver/admin, validates the
transition, funded escrow, no pending handoff or open claim, no paid loss,
storage hold expiry and single-use recipient code; it may then collect recipient
fees, post financial entries and mark the parcel delivered. This proof never
calls that function, creates a shipment, changes its status, assigns a driver,
or simulates a funded parcel. Existing printed tracking references are lookup
assistance only and are not recipient credentials. A local-only product needs
an explicitly approved non-transport quote/payment policy (including native
currency, station fees, refunds/claims and settlement), canonical same-Station
creation, a canonical deposit-to-held-shelf state path without a driver,
and an evidence-linked authority for custody/return that cannot be bypassed
by legacy transitions. A missing smartphone or street address requires a
verified assisted identity and consent workflow, not a guessed party.

## What the fixture proves

* Exact one-site active origin/destination, canonical fixture intake anchor and
  one-piece manifest, no driver/pending handoff; positive measured weight,
  permitted ambient package dimensions and a dedicated shelf. Separate sender
  and recipient consents and risk/hold/refund/claim conditions are required.
  Zero total, zero sender funding, zero recipient fee and escrow `none` are
  a **synthetic no-money sentinel**, not a claim that such an escrow state or
  free product exists in production.
* A distinct staff LOGIN with active exact identity/device/site/party scope can
  execute a narrowly scoped owner-definer function (fixed search path, public
  revoke); sender/recipient/foreign roles cannot execute; no direct observation,
  evidence, private-source mutation or role impersonation. Owner-only fixtures
  stand in for genuine supervised identity and immutable party proof writers;
  they are **not** a PIN, receipt, tracking reference or real authority.
* Append-only intent chain: deposit -> ready -> collection_review, or expiry
  -> return_review; expiration alone never frees an occupied shelf. Only
  synthetic terminal *review* frees a synthetic slot. Exact authenticated
  proof must bind prior event, party, package, site and still-valid non-revoked
  attestation. Changed request replay, stale predecessor, terminal repeat,
  hold/refund/claim, stale identity, expired/reused proof fail closed.
* Transaction-wide source SHARE locks, event SHARE ROW EXCLUSIVE lock, unique
  request/predecessor/deposit and proof references serialize last-slot
  occupancy and replay. Repeatable-read/serializable are intentionally refused
  before locking so stale snapshots cannot book a second slot. Native test
  proves concurrent occupancy and rollback. No real inventory row changes.
* Dedicated fixture shelf pool is intentionally isolated from the depot's
  synthetic allocation lane, **not** a second live stock ledger. A real
  implementation must use one canonical multi-flow capacity reservation with
  transactional slot/stock and custody ownership, real measured dimensions
  and site supervisor handover, formal incident/claim/return policy, trusted
  recipient proof and verified checkout/funding events where required. No
  activation until those sources and actual restricted runtime logins,
  cross-flow capacity races, real no-smartphone assisted collection and money
  reconciliation pass protected acceptance. Current fixture also deliberately
  refuses cold-chain and multi-piece rather than inventing broader support.
