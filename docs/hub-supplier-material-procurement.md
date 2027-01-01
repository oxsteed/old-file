# Hub supplier material procurement: exact HTG cost

This is an operational **code path**, not a supplier enrolment, banking,
conversion-provider, or production-payment authorization. It is distinct from
the isolated entrepreneur trial and requires the existing Hub operations,
warehouse, invoice Credit, wallet and currency rails to be available.

## Supported material sources

- An independently reconciled exact inbound lot from a previously collected,
  canonical HTG Hub marketplace purchase (the existing source path).
- A single positive integer-unit material item on a USD business invoice
  issued by its active business owner to the authenticated Hub merchant.
  The supplier must be independently enrolled for the canonical invoice_seller
  Credit surface. The existing invoice Credit rail currently accepts USD only.
  The material source uses an exact HTG-to-USD conversion **and purchase in one
  database transaction**, rather than revaluing an arbitrary previously paid
  invoice.

Other currencies, multiple/mixed lines, cash/card/external or already paid
invoices, unsettled supplier/import quotes and legacy logistics purchase-order
estimated landed/deposit fields do not prove an HTG material acquisition.
No estimated exchange rate, arbitrary declared cost, or payment assumption
is substituted. The merchant can use a supported route or reconcile external
evidence through the existing financial system; unverified material costs
remain missing, not zero.

## Workflow

1. Merchant enters the canonical unpaid invoice ID in Hub Materials. The
   server checks exact authenticated invoice payer, single material item
   quantity and price, validated supplier business, USD invoice, unpaid
   amount and no competing payment evidence. It lists exact single-line
   lot-tracked EA inbound notices not yet received or bound.
2. Merchant confirms the exact invoice digest, quantity, price and inbound
   notice. This records an immutable binding, without charging or receiving.
   The existing HTG Hub-order source and USD supplier source share an
   exclusive ASN binding.
3. The exact issuer can open **Material purchase requests** inside the
   existing Business Invoices workspace and attest the invoice, lot,
   quantity and actual physical package code. Only its digest is stored;
   operators cannot retrieve it or the purchase amount.
4. Merchant requests a current exact-target Credit quote (the existing
   canonical official/reference rate provider, including fresh BRH data for
   HTG), or reviews an existing customer-owned reviewed quote providing the
   exact USD invoice total. The quote exposes the HTG principal, conversion
   fee, total HTG debit, rate, USD target and expiry. There is no debit
   until explicit confirmation of those exact terms.
5. On confirmation, the same transaction locks the source, invoice and
   quote; rechecks all scopes, invoice terms, canonical invoice eligibility,
   wallet role, rail, conversion screening and purchase agreement controls;
   executes the canonical currency conversion and canonical invoice purchase;
   updates the existing invoice from its actual posted ledger and records
   immutable linked conversion and purchase IDs. A failure rolls the whole
   transaction back, including conversion and fee. Retries must match the
   original terms and never debit again. An unresolved external Stripe
   intent, payment proof, matched payment or previous invoice purchase
   blocks new funding; it is not silently canceled or ignored.
6. Independent warehouse operator confirms the actual package code and
   reconciled receipt for the exact ASN, lot, SKU, quantity and receiving
   operation. Source, funding and allocation records remain immutable.
   This does not create a physical receipt or manufacture inventory.
7. Batch material accounting uses the same immutable issue movement sequence
   as existing Hub-order materials, allocating actual HTG debited principal
   plus fee by cumulative integer flooring. The exact USD acquisition
   value, quote identity and rate remain traceable. A posted refund or
   chargeback invalidates the source proof; cost becomes unavailable rather
   than invented or silently reversed. Closed/inconsistent supplier identity
   or invoice terms are conservatively withheld for reconciliation.

The recorded amount is verified cash acquisition cost; the system does not
claim separate freight, customs, recoverable tax credits, or external remittance
amounts without their own verified evidence.

## Verification

The existing mandatory native `hubMaterialProcurementNative.db.test.js`
suite is extended with real PostgreSQL and canonical Credit conversion,
purchase, invoice synchronization, journal proof and refund. Synthetic upstream
fixtures represent prior reviewed sanctions outcomes, official rate records
and physical warehouse observations; no provider call, actual customer,
goods, payment or production transaction is used. The test verifies:
- authenticated source and independent supplier/operator, exact invoice/ASN;
- unscreened customer refusal and no balance change;
- linked external card intent refusal (synthetic ID, no provider interaction);
- changed exact quote/fee refusal and exact agreement-limit rollback after
  conversion, leaving the HTG wallet and quote unchanged;
- concurrent once-only conversion and USD purchase, exact HTG debit including
  fee, exact paid invoice, immutable source and independent receipt;
- cumulative HTG cost recognition and posted partial refund invalidation.

The mounted `hubMaterialProcurement.browser-check.cjs` exercises the actual
React merchant, supplier and operator workflows with synthetic API responses,
including fee-inclusive quote display and explicit final consent. The native
suite owns the financial correctness assertions; the mounted test does not
pretend to be a provider/payment integration.

### Separate raw-material book-cost reconciliation

The Hub statement also exposes the exact amount paid for **linked and funded**
material sources, split into (a) funded sources awaiting independently verified
receipt allocation, (b) verified material issued to production, and (c) remaining
linked raw-material book cost. A proposed/unfunded source is not a payment.
These are acquisition/inventory values, not an additional operating expense or
a valuation of all warehouse inventory. Finished-batch COGS remains computed
from the exact sealed material movements and separately verified labor, including
conserved rework lineage; it does not deduct the acquisition a second time.

For each allocated source, the actual receipt entry must occur exactly once
for the pinned quantity; cumulative sealed assembly issues plus remaining
ledger quantity must equal that quantity, with no unexplained adjustment,
shipment or disposal. Issued cost is the floor of exact paid minor units times
issued units divided by original quantity; the balance is retained as raw book
cost. A duplicate binding, refund or missing payment proof, unsealed issue or
unexplained quantity movement makes the entire linked aggregate unavailable and
blocks verified operating margin, rather than publishing a partial sum as a
total. This does not automatically restock, refund or value unlinked goods.

## Optional procurement service fee (planning only)

The merchant's scoped supplier-material workspace includes an illustrative
0–200 basis-point service-fee calculator. A current authorized supplier
quote may also be previewed using the same exact quote, source, payer and
expiry checks as the canonical conversion review. The server uses that
quote's verified USD target, HTG conversion principal and fee; it does not
create a new quote or accept browser-provided monetary fields in this mode.
In illustrative mode all amounts are unverified, and no actual FX rate is
derived. Both modes explicitly separate supplier principal, FX fee and a
hypothetical service fee calculated on HTG supplier principal only. HTG
illustrations cannot invent an FX conversion fee. The hypothetical total is
principal + FX fee + proposed service fee, while the actual additional fee is
always zero and no fee-tax allocation is asserted. Current quote evidence is
not payment evidence.

The preview never changes invoice, wallet, quote, journal, receipt,
procurement quantity or raw-material cost. Canonically posted supplier + FX
cost remains the only recognized source-cost evidence; the proposed service
fee does not enter the funding confirmation or operating margin. Actual
charging would require independently approved terms, tax basis, ledger and
reversal policy, and explicit payer authorization. Existing supported USD
invoice conversion+payment remains exactly unchanged.
