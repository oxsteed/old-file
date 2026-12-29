# Clinic billing/pharmacy authority and disclosure fence

Source-only successor to exact integrated clinic head
`2bcd032f0e915159b0cd1654ad208e92abe7d200`. The clinic remains disabled.
No actual clinic, patient, provider, payment, production data, deployment
or data classification changes.

## One shared lock order

This patch deliberately depends on the independently assigned shared
`clinicService.requireMembership(clinicId,actor,roles,client,{clinicWrite})`
contract. Transactional membership must lock active, undeleted facility
row **FOR SHARE** (FOR UPDATE for facility settings/sequence mutations)
then exact active staff row **FOR SHARE**; only then acquire patient locks
in sorted order, then child, prescription/dispense/invoice/stock locks.
Staff management retains clinic FOR UPDATE then staff. No transaction
should first hold a patient lock and then request a clinic lock. Facility
suspension/revocation must actually conflict with these locks.
Preflight membership is an early permission check, not mutation authority.

All 17 billing/pharmacy write paths now call the shared transactional
requireMembership immediately after BEGIN and before any child/patient
read or write. Invoice creation and Credit FX settings use
`{clinicWrite:true}` so the counter/settings update cannot deadlock on
a SHARE-to-UPDATE conversion. New Credit settlement remains refused;
the settings endpoint cannot enable it. Catalog/config/aggregate money
reads also re-authorize in the transaction.

Invoice detail/list and prescription disclosures identify scoped candidate
rows, lock all represented active patient rows in sorted order FOR SHARE,
re-read and require exact selected row/patient identity. They record each
patient disclosure with the actual locked actor role in the same
transaction; the response is built and committed only after audit succeeds.
Audit failure, changed scope or revocation rolls back and returns no data.
The same lock order prevents audited disclosure from waiting on a patient
FK while holding a facility lock in the opposite order. No added role
grants or unrestricted medical decisions. Historical manual/unverified
Credit handling and cash-only amounts remain unchanged. Aggregate
reconciliation has no patient ID or chart details and stays role-scoped;
per-patient list/detail actions are logged as `invoice_list_read`,
`invoice_detail_read`, `prescription_read`. Billing/pharmacy controllers
log constant generic failure labels instead of raw unexpected DB/crypto
errors. Validated ClinicError replies remain scoped to authorized requests.

## Separate request identity (required before real operations)

Do not infer that two equal cash amounts or dispense quantities are the
same action. The current patient/invoice/prescription/lot locks prevent
overpayment/overdispense, but two valid equal partial operations can both
commit. A later explicit schema/client change should require a stable
random UUID generated once per deliberate payment or dispensing action,
kept across that action's network retry. Never generate a new UUID on
automatic retry, persist clinical payload in browser storage, or infer
identity from a manual reference. Reject unknown/malformed IDs.

Proposed additive fields: nullable `request_id UUID` on each
clinic_payments and clinic_dispenses initially for legacy rows, with unique
partial index on `(clinic_id,request_id)` where nonnull for each operation.
New runtime writes require nonnull ID; do not silently synthesize IDs
for historical records or retroactively dedupe. Bind replay to exact
facility, actor authorization, invoice/prescription, tender, normalized
integer-cents amount/whole quantity and optional normalized reference
using persisted canonical fields, not a guessed amount-only heuristic.
Use existing transaction and lock order; after patient and invoice/rx
lock check existing request row across entire clinic. Exact replay returns
immutable original operation identity, amounts, allocations, and explicit
replayed flag; changed input/subject/actor rejects 409 (no cross-patient
receipt disclosure). Concurrent same ID across subjects is backed by unique
index: rollback completely then independently re-authorize and compare
prior in new transaction; never treat uniqueness error as success by itself.
Clinic UI fetches current invoice/prescription after acknowledgment; current
void status is explicit rather than reporting a voided cash/stock action as
new success. Add stable IDs to UI action state, same ID on retry after
communication failure, reset only on clear new action. Require native
concurrent exact replay, wrong clinic/actor/payload, voided replay,
rollback/new retry and lost acknowledgment browser tests. Update registry
for new fields. No provider charge/debit integration until authoritative
settlement identity and globally one-use verification independently exist.

## Separate non-destructive invoice void history

Current voidInvoice deletes its lines to release bill-once source
reservation. A future additive design should retain original line values
and source links. Add explicit nullable released_at (and audit actor
where required) to invoice lines, replace dispense/lab unique partial
indexes to reserve only active lines, and update all eligible-source
queries to NOT EXISTS active reservation. Invoice void transaction locks
facility/staff/patient/invoice, verifies zero actual completed payment
evidence (not cached total only), marks line reservation released with
invoice void evidence, retains historical quantity/price/source and
original issued totals; old invoices read immutable historical lines
labeled voided. New invoice may bill only still-valid completed
dispense/resulted test with no active reservation. No hard delete of
issued lines. Require native competing void/rebill, cash reversal,
inconsistent source and mixed-version compatibility rehearsal. Existing
old writers could still delete history and old readers could block
legitimate rebill; prior versions must be fully drained and disabled
before activating revised runtime. Do not drop any historical record or
rewrite applied migration checksums. Existing behavior is not asserted
audit-ready by this patch.

## Verification

Manual lightweight synthetic Node tests:
`node --test server/scripts/clinic-billing-pharmacy-authority.test.cjs`.
Tests inject a mock shared membership implementation, no database or
provider. Every 17 write + nine read paths exercise transactional
re-authorization failure before child queries, rollback and clinicWrite
intent. Invoice detail/list and prescription read prove sorted patient
share before audit, successful audit commit, audit-failure rollback,
changed identity refusal, preserved Credit gate and generic log output.
Actual clinic/staff database lock semantics belong to the coordinated
shared core implementation and require integrated native/CI rehearsal;
mock tests alone are not proof of database concurrency or pilot readiness.
