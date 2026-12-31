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
