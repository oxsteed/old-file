# Hub merchant fee proposals — preview only

This software does not authorize, collect, accrue, settle, deduct or refund a
nonzero marketplace fee. Ordinary Hub commerce retains its existing zero fee.
A fee proposal may be reviewed and acknowledged for future configuration, but
that acknowledgement is **not payment consent** and cannot authorize future
charging. Any later activation needs approved executable terms and fresh
merchant consent. No live price, tax rate or fee is seeded.

## Implemented contract

- Both the operational Hub prerequisites and
  `OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED=true` are required for the API.
  The merchant and administrative panels additionally require
  `VITE_HUB_MERCHANT_FEE_PREVIEWS=true`; both flags are absent/off by default.
- An identified independent super administrator with operations and financial
  permission and fresh sensitive reauthentication can offer an exact immutable
  proposal to a current approved Hub merchant. The offer pins original merchant,
  custody, business, revision, proposed basis points, HTG currency, goods
  subtotal basis (excluding buyer tax and shipping), floor-to-minor-unit
  calculation, proposed inclusive fee-tax treatment and pending posting status.
  Digest matches the pinned terms in JS and PostgreSQL. No user-supplied free
  text, addresses, or banking credentials are stored.
- The current original merchant alone can acknowledge the exact latest digest
  as `accepted_preview_only` or decline; the decision is one-way and historical
  revisions remain immutable. New owners cannot read or accept the prior
  owner's proposal. An account cannot impersonate merchant or administrator.
- A preview uses the actual scoped marketplace catalog product and reviewed
  offer, verified quantity and current unit amount. Buyer tax is derived from
  the canonical checkout tax engine. The hypothetical fee is
  `floor(item_subtotal_minor * proposed_rate_bps / 10000)`. Amounts are
  exact integer minor units with bounded total; buyer tax is separate and no
  actual fee-tax allocation or rate is asserted. Actual charged fee remains
  zero even if the owner acknowledges a nonzero hypothetical rate.
- Every preview is immutable and can be retried using the same exact request ID.
  The preview does not allocate stock, create an order, reserve funds, post a
  ledger entry, or become a settlement instruction.
- The actual Hub checkout already constrains order `fee_bps=0`; the additive
  check also requires the linked financial attempts to have zero rate, amount,
  `not_due` state and no fee journal link. A corrupt historical nonzero record
  blocks this migration rather than being silently rewritten.

## What must exist before activation of a nonzero fee

Existing canonical `fee` transactions support only merchant payable → platform
revenue and require no agreement. Original purchase refunds return payable to
the wallet; they do not reverse fee revenue. The existing administrative
settlement selector filters by agreement (so a null-agreement fee is excluded);
automated settlement aggregates posted positive fees only. The settlement header
currently requires nonnegative `fee_cents` and uses
`net = gross - refunds - fee`. A negative net fee for a prior-period refund
cannot simply be inserted or disguised as a purchase/refund/adjustment.

A complete additive code contract must implement:

1. Independently approved seller-specific taxable fee basis and rate, rounding,
   tax-inclusive/exclusive allocation, revision and effective date, exact
   accepted terms on each order/seller child. No retroactive settings, hidden
   fees or changes to a previously accepted buyer total. Activate only after
   a fresh merchant consent distinct from proposal acknowledgement.
2. A canonical fee journal leg bound to the exact posted original purchase,
   seller's payable account, correct partner/agreement and HTG fee amount,
   credited to the correct platform revenue account. Post atomically only on
   verified collection, with unique durable idempotency for the original sale.
   Preserve separate merchant/customer accounting and buyer receipts.
3. A dedicated signed reciprocal fee-reversal journal type, not a fabricated
   customer refund or generic adjustment. Bind exact original fee transaction,
   matching merchant payable, platform revenue, agreement, owner, currency,
   and original purchase. Validate cumulative amount under original purchase
   and fee locks, cap at originally collected fee, and post the precise
   cumulative delta once for authorized partial/full refunds or external
   canonical adjustments. If a refund is unpaid or partially funded by a
   third party, the approved fee-base rules must determine its fee consequence.
4. Both manual agreement-scoped and automated partner/currency settlement
   aggregation must account for signed fee reversals, including prior-period
   reversals, without inflating sale gross or mislabelling refund amounts.
   Schema, statement PDFs/exports, payout approval/netting, reserve and
   reconciliation checks must explicitly represent a distinct nonnegative
   reversal amount or equivalent reviewed signed contract. No double deduction
   of fees or premature payable payout.
5. All old and new authorized refund/dispute writers must use the same exact
   reciprocal canonical rule including external partial refunds and admin
   retries. Existing Credit/Mail/payment paths must retain their existing
   semantics. Introduce activation only after native PostgreSQL tests prove
   exact atomic collection, concurrent retry, partial/full refund, cross-period
   settlement net, no negative/inconsistent liability, duplicate prevention,
   and receipt/statement parity. Existing orders must remain zero.

Agreements and platform approval are operating prerequisites in addition to
this software work. No test fixture establishes a live merchant fee.

## Verification

`hubMerchantFeePolicy.test.js` pins arithmetic, zero journal boundary and
immutable proposal/preview behavior. With a disposable PostgreSQL WASM fixture,
it exercises the exact migration and service, including default-off, wrong
merchant, stale revision, replay and attempted fabricated fee state. The
existing fully migrated `hubCommerceNative.db.test.js` also exercises the
preview/acknowledgement using an actual published Hub product immediately
before its ordinary zero-fee collection; no monetary fixture represents live
funds.

## Linked journal reconciliation (read only)

The merchant and independent administrator views now query the existing
order and financial-attempt records, and canonical journal references
`hub_marketplace_order` and `oxsteed_credit_purchase` (including a recorded
fee transaction link), deduplicating the journal IDs. They expose only
aggregate order, attempt, linked journal and posted fee counts and the
observed HTG posted fee amount. An unexpected fee reference, even in another
currency or not yet posted, or an inconsistent fee link is flagged for
review rather than shown as zero. An empty order scope is explicitly not
verified activity. Other unrelated or unidentifiable partner entries
are not attributed, so the result is not an account-wide audit, proof of a
settlement, or permission to charge. The preview amount remains a separate
hypothetical value and the configured actual rate remains zero.

## Decisions required for future signed accounting

The blocked activation requires an approved allocation of fee revenue and
fee tax, including the correct dedicated ledger account(s) and jurisdictional
tax treatment; a policy for fees on merchandise refunds versus tax/shipping,
third-party-funded awards and chargebacks; and precise treatment of cross-period
fee credits. For example, a proportional refund rule would calculate a
cumulative rounded entitlement based on the original immutable fee basis,
then reverse only the increment over prior posted reversals and cap the
sum at the original charged fee. A full eligible refund should reverse the
full original fee under that rule. The allocation of a partial refund to
merchandise versus tax must come from approved canonical evidence, not an
inferred formula over gross refund alone. No such rule has been selected here.

A cross-period reversal must credit merchant payable and debit the original
fee revenue (with any tax reversal correctly allocated); it cannot debit the
customer or masquerade as another purchase. The previous approved settlement
must remain immutable; the next statement must represent that reversal as a
distinct amount, including a fee-credit-only period and any carry-forward
liability, with exact one-time inclusion in manual and automatic cycles.
A payout cannot erase or count the same obligation twice. Only after the
canonical journal, signed settlement contract, all external refund writers and
native integration tests support these approved decisions can a new, explicitly
assented fee policy replace the zero-only guard.

## Implemented scenario calculator (not a settlement instruction)

The server-only `hubPricingAccountingPreview.js` models an explicit proposed
merchandise-only rate, including 300 and 500 basis points. It accepts exact
minor-unit allocations of the original merchandise, buyer tax, shipping and
refundable deposit, with explicitly allocated refund events in chronological
UTC calendar-month buckets. These are scenario values, not imported journal
evidence: no external purchase reversal, chargeback, provider receipt or
dispute is verified merely because a caller gives an event reference.

The proposed fee is floored once on original merchandise; each modeled
refund reverses the increment of
`floor(original_fee * cumulative_eligible_merchandise_refund / original_merchandise)`.
Every original component is independently capped, a duplicate event reference
is rejected and a full eligible merchandise refund reverses the original fee
exactly, even after rounding several partial returns. Tax-only, shipping-only
and deposit-only refunds do not reduce the modeled merchandise fee. Later
periods report separate nonnegative fee debits and credits and a signed net fee
(negative for a credit-only month); earlier closed periods are unchanged.
The merchandise-net subtotal excludes shipping, deposit and buyer tax; it is
neither a payout nor a verified profit. No fee-tax allocation is assumed.

The existing journal direction constraint in
`20261216160000_credit_stations_followups.sql` requires a fee's agreement to
be NULL and direction payable → revenue. The manual agreement-scoped
aggregation in `oxsteedCreditAdminService.js` and automatic aggregation in
`oxsteedCreditSettlementCycle.js` aggregate positive fee transactions only.
Therefore these scenario results must not be posted, netted into a payout,
or represented as actual money. The calculator has no ledger, tax engine, DB
or payment writer dependency; actual fees stay zero. An independently
approved exact taxable policy, reciprocal original-fee journal type, immutable
cross-period settlement/receipt contract and fresh merchant authorization
remain prerequisites. A pricing proposal is not such authorization.

The centralized Pricing administrator panel reuses the merchant-scoped
revision workflow, with editable draft suggestions of 300 bps for
self-service and 500 bps for managed fulfillment. These suggestions never
select an active rate. The admin scenario endpoint requires independent
financial and operations permissions and the approved merchant custody;
its original amounts are explicitly hypothetical. The merchant refund
scenario pins the recorded preview's original subtotal, buyer tax and
rate, rather than accepting substituted original amounts; no shipping or
deposit was included in that recorded preview. Both calculators are
read-only, with hypothetical refund allocations and signed period views.
The authenticated UI discards stale-session responses and does not submit
a proposal after the authentication epoch changes.
