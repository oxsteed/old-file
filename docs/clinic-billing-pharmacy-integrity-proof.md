# Clinic billing / pharmacy integrity review

Scope: exact unmerged clinic candidate d7c64eff881dae55a74deadb400d245f170fc618.
Source-only corrections; no real payment, wallet/provider action, clinic,
patient, notification, production activation, or data rewrite.

## Verified defects and fixes

* Reference-only OxSteed Credit could create a completed payment against any
  clinic invoice without authoritative wallet debit/transfer proof; duplicate
  references were only clinic-scoped and reusable after void. New Credit
  settlement is refused even if a rate/reference exists. Cash in the same
  invoice currency remains accepted. Historical completed reference records
  are not changed or claimed as verified; invoice read marks reconciliation
  required, preserves recorded status/amount, suppresses settled amount and
  balance, separates recorded/unverified reconciliation and all outstanding
  unverified counts, and blocks invoice mutation until corrected. Explicit
  void of a manual record is record correction (no wallet refund); it can
  recalculate the cash-only balance. Do not activate verified Credit until
  authoritative transaction identity, payer/merchant/clinic binding,
  currency/amount, one-use settlement, provider reconciliation and a
  transactional wallet integration exist. Cash verification here means
  cashier-recorded tender, not independent provider assertion.
* Original invoice construction selected a completed dispense without
  locking it; a concurrent void could return stock despite the invoice
  billing it. Patient-first active-row lock across billing and pharmacy,
  dispense row lock during invoice assembly, scoped re-read under lock,
  deterministic lot order, prescription-before-dispense/lot lock and
  payment invoice-before-payment lock prevent those concurrent outcomes.
  Void return validates exact line/stock/lot/tenant custody and quantity,
  preserves cancelled prescription status and refuses a missing legacy
  prescription rather than guessing. Cancelled/no-show visit cannot
  dispense. Auto-generated lab/dispense lines cannot be manually deleted.
* Monetary input rejects ambiguous/null/overprecision values. Decimal line
  and discount math uses integer-cent calculations; reported tender
  reconciliation separates invoice currencies instead of summing unlike
  currencies. Historical cross-tenant child references fail closed and
  foreign invoice numbers cannot leak on a pharmacy correction.
* `20261229124500_clinic_billing_pharmacy_scope.sql` depends on the
  independently assigned `20261229124001_clinic_reminder_scope.sql` parent
  patient/visit indexes and `20261229124002_clinic_lab_scope.sql` lab order
  index (no duplicates). Sixteen validated composite foreign keys protect
  clinic/patient/visit/prescription/medication/dispense/invoice/lot custody;
  DEFERRABLE INITIALLY DEFERRED allows coherent multi-table patient merge in
  one transaction while refusing inconsistent commits. Existing malformed
  historical rows cause the migration to fail rather than silent correction.
  No schema columns, classification registry edits, or historical relabeling.

## Limits and activation blockers

Locks prevent overpayment and overdispense, but they do not identify retries.
Two legitimate partial cash payments or partial dispenses may have identical
amount/quantity and both must be permitted; neither matching amount nor a
manual reference is valid idempotency evidence. Before real activation,
implement stable client-generated operation IDs scoped to clinic+operation,
unique database enforcement, exact immutable request payload binding and
same-result replay after lost responses; mismatched replay must refuse.
Keep any future real wallet transfer identity globally unique and verified.
No guessed idempotency or silent dedupe has been introduced here.

The existing legacy `clinic_dispense_allocations` table lacks clinic or
medication fields; composite FK cannot enforce shared clinic/medication
across its two existing parent IDs without additional cross-row schema
design. Application now verifies its exact returned quantity and parent
custody before stock return. Invoice line same-tenant source patient identity
also requires coordinated application scope (the line has no patient_id).
A future immutable financial correction ledger should preserve original
voided invoice line snapshots rather than deleting them to free bill-once
reservation; existing void-invoice behavior remains, not a new accounting
policy. Offline sync/real payment idempotency and that audit-retention design
are explicit remaining decisions, not proven complete by row locks.

## Native verification

Manual Mac-only isolated test:
`node --test server/scripts/clinic-billing-pharmacy-integrity-owner-native.cjs`.
Starts unique disposable native PG16 cluster via local private Unix socket
(no TCP, no DATABASE_URL, no real database). Loads exact original clinic
migrations and actual service source with an injected isolated PG Pool,
synthetic encryption key and fake records. Exercises new Credit refusal
across two tenants, historical unverified display/correction, cash concurrent
bound, concurrent invoice/void consistency, cancelled prescription and
duplicate void, patient tombstone wait/refusal, currency/decimal precision,
cross-tenant corrupted legacy data fail-closed, and the actual new migration's
validated constraint refusal and atomic patient merge. The standalone test
uses exact parent unique-index names/key shapes from separate branches; full
integrated migration rehearsal remains required. Existing generic clinic DB
tests expecting false Credit settlement must be updated to assert refusal,
not skipped or weakened.
