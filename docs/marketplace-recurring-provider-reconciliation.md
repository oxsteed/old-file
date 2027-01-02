# Marketplace API recurring billing: evidence before activation

Marketplace's existing one-time entitlement remains unchanged. The former API subscription route wrote a fictional active subscription without a provider subscription ID; that is already fenced by the prior Marketplace migration.

Recurring enrollment, change of plan and refund issuance are **unavailable**, not mocked. There is no approved retail merchant recurring charge, maker/checker tariff, platform fee, tax allocation, refund reversal or settlement-across-period contract. No Stripe Checkout session or subscription is created by this work, no marketplace credit or payable is posted, and a recurring evidence record does not grant an API entitlement. A direct connected-account invoice is not a canonical Marketplace sale.

A separate, default-off evidence workflow can reconcile a pre-existing real provider subscription only when all these conditions match:

- authenticated customer owns the existing subscription row and exact purchased order line;
- that line belongs to the business-owned digital listing specified in the reviewed contract;
- API product is recurring; exact configured monthly price/currency and actual seller's connected account match;
- the provider's subscription metadata explicitly contains exact API product ID, order ID, order item ID, customer ID, listing ID, and reviewed contract revision;
- paid-current evidence requires a single matching monthly price, current billing period, single corresponding invoice line, paid matching invoice, succeeded corresponding payment intent and exact paid charge with explicit non-dispute/refund data;
- an unknown response shape, unavailable payment data, changed price or missing original purchase proof cannot constitute verified current payment. This intentionally fails closed on provider API versions where the necessary invoice payment data is absent.

Enablement requires `MARKETPLACE_RECURRING_RECONCILIATION_ENABLED=true` plus a deployment-reviewed `MARKETPLACE_RECURRING_PROVIDER_POLICIES` mapping keyed by API product ID. Each entry supplies `marketplaceProductId`, `accountId`, `priceId`, `currency: "USD"`, `monthlyMinor`, and `contractRevision` (SHA256). The mapping is not an enrollment authorization; it must follow real merchant approval and reviewed provider account scope. No values are provided by default, and practice mode is refused. Existing unlinked/legacy keys are not backfilled or reclassified as recurring entitlements.

POST `/:productId/recurring/reconcile` and POST `/:productId/recurring/cancel` on the existing authenticated API-products router accept `subscriptionRowId` and `orderItemId`. Cancel is a protective period-end request only, after retrieving and matching the provider's identity; it uses a stable idempotency key, and reports confirmation only from the provider response. No client-supplied provider reference is accepted. Both paths serialize on the existing subscription row and reject impersonation. Provider calls have a bounded timeout. Failed reads/cancellation do not claim success.

Connected account subscription and invoice events are isolated from platform plans. Matching existing reviewed bindings trigger a fresh provider read, not a stale event snapshot. A scoped digest gives exact event replay idempotence in the same database transaction. Recognized invoice-linked charge refunds update evidence and unrelated connected events remain outside this lane. The default-off flag and missing contract mean no production enrollment or active grant is introduced. The current provider-version and connected-event contract must be tested against a non-production approved merchant before configuration.

To launch actual recurring sales, approve the initial purchased-line meaning (setup charge versus first paid recurring period), seller recurring offer, starting billing period, change/proration, tax, merchant receipt, net payable, platform fees and exact full/partial refund reversal/chargeback settlement. Then integrate canonical ledger posting and authoritative recurring entitlements with rollback, privacy retention, buyer UI and native provider sandbox verification. Do not turn on a billing flag merely because synthetic provider tests pass.

## Customer evidence and access safeguards

The buyer order page can show the existing-subscription evidence panel only with
`VITE_MARKETPLACE_RECURRING_RECONCILIATION=true` and the server's separate
default-off reviewed configuration. The buyer-scoped
GET `/api/api-products/orders/:orderId/recurring` returns only exact existing
subscription and order-line identifiers, configured monthly price (not a bill)
and the last stored observation, never provider tokens or account references.
Refreshing performs the existing scoped provider read; customers must affirm
period-end cancellation before requesting it. An uncertain response never
claims success; a subsequent read may confirm the actual provider state. No
new enrollment or subscription key entitlement is enabled. Unlinked recurring
API products no longer let noncreators create or use keys merely because the
Marketplace listing link is missing. Creator access and nonrecurring legacy
unlinked keys retain their prior scope. The actual recurring billing contract,
settlement, and entitlement lifecycle remain blocked on reviewed policy and
provider sandbox verification, not a UI toggle.

Local tests use only synthetic provider objects: recurring SQL evidence,
explicit route authorization and key guards, and mounted buyer/admin UI.
