# Tool rental explicit terms IP width — independent additive repair candidate

Canonical migration 079b defines tool_rental_terms_acceptance.ip_address
VARCHAR(45). The existing authenticated termsController.acceptTerms hashes
the request IP through hashIP (SHA-256, 64 hex) and the user agent through
SHA-256. With the actual canonical relation, a valid synthetic owner's
explicit acceptance fails SQLSTATE 22001; no row is inserted. This leaves
the existing first-invoice owner-terms gate blocked even after valid terms
interaction. This is preexisting, not an encryption-stage failure.

Migration 20261227054600 conditionally widens VARCHAR shorter than 64 to
VARCHAR(64), preserving larger/unbounded VARCHAR or TEXT and refusing an
unknown type. No data rewrite, truncation, rehash, change of raw historical
values, nullable evidence, signing version/time, authorization, terms copy,
consent/invoice policy, API/provider behavior, or source writer change.
The metadata-only original relation file node was unchanged on canonical
synthetic DDL; repeated execution and wider/TEXT drift preserve exact rows.

Actual synthetic PGlite tests use canonical 075b/079b and relevant later
owner-approval/payment-identifier/idempotency DDL, actual termsController
and invoiceController. Before widening: authorized owner acceptance gives
22001, existing invoice gate returns owner_terms_not_accepted; no invoice.
After widening: same authenticated owner stores exact 64-character hash,
same terms version and hashed agent, same duplicate/wrong-role/outsider/
cancelled booking refusal, booking status reads both accepted; owner
invoice reaches the next existing missing-payment-method guard, no invoice
created and no provider/email/action called. Existing renter-time row,
historical raw IPv4/IPv6 and nullable IP remain unchanged. Two tests passed.
No production restore/sweep, activation, deployment or push.
