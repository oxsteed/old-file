# OxSteed Mail international forwarding integration

The international capability starts inactive. No payment or carrier contract is established by software alone. Operations must validate the carrier agreement, customs agreement, insurance, tariff and route coverage, activate the approved capability, approve the specific carrier account and route, and configure the provider HMAC key in server secret storage as `OXSTEED_MAIL_CARRIER_<CODE>_HMAC_SECRET` (64–128 hex characters; actual secret never in database, logs or client).

## Carrier events

Send JSON POST `/api/parcels/mail/international/webhooks/<CODE>` with exactly:
- eventId: stable UUID, unique per carrier
- manifestId: manifest UUID
- kind: carrier_received, in_transit, arrived_entry (in order)
- occurredAt: ISO UTC string with milliseconds

Header X-OxSteed-Timestamp = decimal Unix seconds (±5-minute skew). X-OxSteed-Signature = sha256= + hex HMAC-SHA256, using decoded hex key, over UTF-8 `CODE + "\n" + timestamp + "\n" + JSON.stringify([eventId,manifestId,kind,occurredAt])`. Retries keep event ID and data; refresh timestamp and signature. Exact replay acknowledged without changing history; conflicting ID refused. No payment, customs, delivered, returned, or recipient-proof event accepted.

## Local parcel handoff

An operations administrator independent of customer/carrier records a verified customs reference (opaque uppercase internal reference, not a secret or contact). A cleared, arrived manifest with unchanged destination may be handed off by the authorized carrier account only after reviewing canonical domestic parcel quote. Carrier expressly pays directly from own Credit escrow; external forwarding quote is nonpayment metadata. Stable `mail-forward:<manifest UUID>` reserved idempotency; verify linkage against canonical shipment parties/route, retain canonical custody, recipient proof, claims and escrow gates. Carrier provider receipt cannot mark final delivered. Missing route, capability approvals, credentials, current Box revision or funding fail closed. Signed carrier test events are synthetic; no carrier traffic exercised.

## Optional partner-charge settlement (default off)

A carrier can remain on the pre-existing quote-only flow until a global operations
administrator explicitly reviews and approves a settlement revision. No approval,
provider, credential, endpoint, carrier contract, tariff or payment is seeded. Once
a settlement policy exists, pausing it blocks new quotes instead of reverting to
quote-only. Already-issued quotes retain the immutable policy revision; revised or
paused terms block new payment initiation. Existing obligations remain available
for reconciliation/cancellation. Quote acceptance alone never pays a fee.

The operations desk requires independent approval, a non-secret readiness reference,
and either the carrier-owned eligible USD logistics Credit participant business or
a configured signed external checkout. For internal Credit the authenticated holder
explicitly confirms the exact accepted USD fee. The canonical spend adapter enforces
the enrolled participant, active agreement, wallet limits and rail availability. A
posted, exact purchase with matching wallet and payee is required before custody
progresses beyond carrier receipt. Before physical receipt, confirmed cancellation
returns only the actual outstanding Credit amount through the canonical refund
journal. The holder's authenticated cancellation authorizes the service reversal;
the journal records a system actor and exact manifest reference, never impersonates
the carrier/payable owner. Repeated actions reuse the same obligation. Refunds are not asserted from a
receipt upload or a carrier custody event.

For external collection a reviewed, fixed HTTPS checkout URL and a separate strong
payment HMAC secret must be configured by authorized deployment staff using
`OXSTEED_MAIL_CARRIER_<CODE>_PAYMENT_CHECKOUT_URL` and
`OXSTEED_MAIL_CARRIER_<CODE>_PAYMENT_HMAC_SECRET` (64–128 hex characters; distinct
from the existing custody secret). The exact normalized URL digest is pinned to
the approved revision. The checkout link includes only intent UUID, integer
amountMinor, currency, expiresAt (ISO8601 UTC), and signature. The signature is
lowercase hex HMAC-SHA256 of
`mail-forward-checkout-v1\n` + JSON array
`[intentId,amountMinor,"USD",expiresAt]`. No server-initiated provider visit or
charge occurs. The holder deliberately opens the external page after confirmation.

Provider callback:
`POST /api/parcels/mail/international/webhooks/<CODE>/payment`, body exactly
`{eventId,intentId,kind,amountMinor,currency,providerReference,occurredAt}`,
UUID event/intent, kind collected/refunded/cancelled, nonnegative integer minor
units, three-letter uppercase currency, opaque 8–128 character reference,
strict ISO8601 UTC timestamp. Headers X-OxSteed-Timestamp (Unix seconds, ±300s)
and X-OxSteed-Signature (sha256=<lowercase hex>) authenticate
`mail-forward-payment-v1\n<CODE>\n<timestamp>\n` + JSON array
`[eventId,intentId,kind,amountMinor,currency,providerReference,occurredAt]`.
Retry exact events with the same event UUID/content and fresh signature timestamp.
Repeated references cannot bind to multiple intents; conflicting event replays are
rejected. A full signed payment before expiry is distinct from an internal ledger
transaction; mismatch, late payment, partial refund or conflicting evidence
requires independent reconciliation and cannot advance transit. Pre-receipt
cancellation requests are recorded locally, not claimed as provider refunds;
the carrier must supply exact signed cancellation/refund evidence. No provider
refund API, remittance or payout can be fabricated without an actual contract.
Only evidence digests, opaque keys, exact amounts, statuses and timestamps are
retained (not provider credentials or raw customer payment details).
