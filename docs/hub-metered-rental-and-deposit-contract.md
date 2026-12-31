# Hub metered billing and segregated refundable deposits (owner-approved, default-off)

The current operational rental flow supports reviewed **all-inclusive HTG slot
rates**, with an exact quote, explicit merchant debit, immutable booking terms,
and an idempotent canonical cancellation/expiry refund. It refuses a rate card with a nonzero WMS meter unless the separate reviewed metering policy has been expressly accepted, instead of silently undercharging or double billing. The separately approved metered and deposit paths described below are now implemented as an additive operational candidate. They do not change the original all-inclusive flow or authorize real tariffs or deployment.

## Metered invoices: safe additive implementation

Existing evidence:
- `server/migrations/20261229031300_wms_client_billing.sql`: approved, dated,
  currency-pinned `wms_rate_cards`/drafts, `wms_charge_sources`,
  `wms_record_charge(custody,event,closed_day)`, unique immutable
  `wms_unbilled` per event or closed UTC storage day, exact numeric generated
  amount, and `wms_charge_history`.
- `server/services/warehouseBilling.js`: consumer-only replay-safe charge
  generation, **not** a scheduler, invoice, collection authorization or payment.
- `server/services/hubFinanceService.js`: real HTG `rentals` debit to a
  verified `rental_seller` and a canonical journal-linked refund. A posted
  expense is not an unpaid invoice.

An additive implementation may use those primitives, but should first have
an approved contract specifying which services are all-inclusive versus
metered, rates/validity, tax treatment and who pays. No default tariff,
tax percentage, permission to debit future unknown balances, or invented
storage occupancy. The contract must cover the entire rental and custody
operation time; no hidden charges after a rate expires.

1. Persist an immutable approved **billing contract** bound to the exact
   custody, merchant owner, verified operator business, reviewed rate card(s),
   currency HTG, metered-service inclusion and contract revision. A merchant
   explicitly accepts the exact available terms (not arbitrary future rate
   changes). Do not retroactively meter all-inclusive reservations. Reprice or
   refuse new activity with incomplete/expired terms.
2. Use a dedicated least-privilege consumer credential to call
   `warehouseBilling.consume` for an actual event or `snapshot` for a closed
   storage day. The service—not HTTP inputs—derives quantity, rate, currency
   and amount from immutable WMS facts. Bound backlog pages, preserve
   unpriced/error states, and reconcile missing closed days or events before
   sealing an invoice. Zero rows may be acknowledged but not collected as
   money. Avoid replaying old non-Hub custody charges.
3. Add a sealed invoice header and line items with composite custody/card
   references and unique `wms_unbilled.id` consumption across all invoices.
   A serialized issuance transaction pins merchant, operator, period,
   exact lines, tax snapshot, total minor units and revision. Use exact bigint/
   numeric arithmetic; reject a total outside the Credit adapter's safe minor
   bounds. Do not silently omit charges, use the same meter for included slot
   fees, or sum unknown tax/pricing. Corrections are separate immutable credit
   notes, never mutation of source charges.
4. Customer invoice page displays exact itemized measured quantities and prices,
   tax separately, unpaid/paid/refund/reconciliation states, and exact total.
   Merchant explicitly authorizes a specific invoice revision and amount/currency
   using current authenticated owner scope, verified account, terms, spending
   eligibility, rate limit and no impersonation. No automatic debit on issuance,
   service event, scheduler or agreement to unknown future amount.
5. In one canonical transaction, lock custody/invoice and verify the accepted
   total against the sealed lines and operator participant. Reuse
   `spendWithCreditInTransaction` on the reviewed `rentals` debit surface, with
   immutable reference type `hub_meter_invoice`, invoice ID and stable
   idempotency key. A paid invoice requires exact verified posted HTG purchase
   evidence and correct counterparty; wallet denial leaves it unpaid. Do not
   record payment from an HTTP success flag. A refund/credit note requires an
   authorized reason and exact original purchase; the existing full remaining
   refund pattern is suitable only when refunding the full remaining amount,
   not for arbitrary partial credits. Partial corrections need separately
   verified canonical partial-refund semantics.
6. Merchant statement distinguishes invoiced-but-unpaid liability, paid meter
   expense, tax, refunds and reconciliation-required journal links. Unknown
   amounts remain unknown. Unpaid invoice must not erase custody or block
   safety/return obligations; any service restriction requires reviewed policy.

Verification: isolated native SQL/real canonical adapter tests for two
concurrent issuers, duplicate event/day consumption, tax/rate rollover or
overlap, all-inclusive source exclusion, stale invoice amount or revision,
wrong payer/operator/country, insufficient funds, duplicate/uncertain
payment, refund conservation, and no ledger debit at source generation.
Mounted merchant/operator tests must show true unpaid, pending, paid and
refund statuses. Production flag remains off until actual approved tariff and
settlement readiness.

## Refundable deposits: separate liability, not rental revenue

The current `wms_capacity_rate_terms` has a slot unit price, not a deposit
contract. The current canonical rental debit immediately posts purchase/
partner payable, so treating a refundable deposit as rental revenue and
later refunding it would invent entitlement and allow premature payout.
The canonical hold model used by marketplace has expiry and participant/
surface constraints; a long-running facility deposit cannot be silently
represented as a short-lived sale hold that expires while property is occupied.

Before implementation, approve:
- whether deposits are held vs custodial liability, fixed/contract-derived
  amount, payer and beneficiary, evidence triggering release, expiry/renewal,
  cancellation, damage deduction and dispute/appeal rules;
- a canonical Credit-supported deposit/refund or hold/capture product that
  preserves customer funds, prevents early merchant settlement, and can
  represent exact partial deductions without fabricated purchases.

Proposed contract: immutable approved deposit terms pinned to reservation,
currency, amount, duration and policy version; separate explicit customer
authorization; independent, canonical deposit liability/hold identifier with
unique reservation identity; only confirmed funding satisfies occupancy
when contract requires it. Keep deposit distinct from slot expense, tax and
earnings. Normal cancellation/return releases/refunds exact unused funds once;
damage deduction requires physical evidence and authorized independent review,
disputable notices and canonical settlement to verified beneficiary. Never
extend an expired hold or charge a deposit/damage amount automatically.
A return or financial dispute never authorizes deletion of physical custody
records. Statement displays refundable balance and pending/confirmed
deductions separately from profit.

A new deposit policy and canonical capability are necessary rather than simply
turning on a flag. Do not activate deposits until native concurrency, expiry,
refund/deduction, disputes, and partner settlement conservation tests pass.


## Implementation of the approved safeguards

The owner approved the following software behavior: itemized metered invoices require explicit merchant approval of the exact sealed revision and amount; a refundable deposit is a separately reserved customer-wallet liability, never operator revenue; a disputed deduction requires independent review and separate financial approval. The corresponding code remains behind operational gates and does not create a tariff, deposit obligation, actual funds or live facility.

- Metered terms use exact independently approved WMS rate cards, explicitly reviewed tax-inclusive treatment, and the merchant’s immutable acceptance. Existing warehouse charge evidence and closed-day snapshots drive sealed invoice lines; all-inclusive storage is excluded from duplicate billing. Only an explicitly accepted exact invoice can invoke the canonical HTG payment. Closed-day/event incompleteness, unpriced or contested evidence remains visible in the statement and cannot be silently treated as zero.
- Refundable deposits use the existing canonical non-expiring customer-wallet reservation with an immutable reservation-linked subledger, not a new journal type, partner payable or front-end-only balance. Eligibility, spend limits, participant agreement and exact deposit terms are checked. The reservation does not debit the customer wallet balance or create operator earnings. Normal terminal release returns the reserved funds, including during a feature pause.
- A claim pins bounded reason, exact amount and an evidence digest. The digest is a reference, not independently verified document bytes or proof of damage. A reviewer must attest the exact underlying authorized evidence was reviewed, after a submitted dispute or a recorded recipient-scoped claim-notice read and at least 48 hours to respond, with separate reviewer attestation of verified opportunity; a different financial approver with current reauthentication alone may execute the exact approved deduction. The canonical reservation is released and the capped posted deduction is made in the same transaction; the remainder stays with the customer. No worker forfeits funds or issues a deduction automatically. Existing liabilities, disputes and protective returns remain separately readable during pause; new financial commitments remain gated.
- The financial statement separates verified paid metering, sealed unpaid accrued charges, known unbilled charges, reserved refundable liability, actual approved net deductions and verified inventory disposition loss. Unresolved or incomplete evidence makes the verified operating margin unavailable. A deposit reserve is not an expense or operator revenue.
- Independent quality disposition requires the original failed seal, an exact physical quarantined lot and three appropriately authorized separate actors for request, decision and execution. A disposal writes one immutable canonical negative warehouse movement for the exact lot; retries reuse the same operation and cannot double-decrement. Rework stays quarantined and supports independently recorded fresh checks; a fresh pass does **not** authorize sale or release of the original failed seal. Real re-release requires separately authorized new production lineage rather than bypassing the original guard.

The actual agreed tariffs, participant enrollments, real physical evidence-review procedures, role provisioning and staged site activation remain launch prerequisites. Tests use only disposable synthetic records and funds.

## Isolated verification

Fresh exact migrated PostgreSQL 17 SCRAM wrapper: six native suites, 10/10 tests. The metered fixture posted actual WMS service evidence and exact sealed 300 HTG-minor invoice, refused amount mismatch and overlapping storage/pallet charges, preserved original payer-only paused access, prevented duplicate payment, reconciled partial and reviewed remaining refund, and returned unknown margin for uncovered/expired rates. The deposit fixture reserved 1,200 HTG minor without moving wallet balance or creating payable revenue, refused direct or unauthorized release/debit, processed a 400-minor independently approved deduction and released the remaining 800, verified statement and notice/read-opportunity guard including muted/unread refusal, and preserved pause-safe returns. Review attestation is recorded in the canonical hash-chained compliance audit. Native QA disposition separately passed exact 100-unit disposal and repeated-execution guard; new recheck remains quarantined. The composed production-to-Station regression still passed 100 manufactured, 10 collected, 90 remaining. Test databases were removed; no real funds, people, physical equipment or tariff activated.
