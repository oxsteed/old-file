# Reviewed restaurant reserve pricing

The existing reserve purchase is not the ordinary zero-platform-fee
restaurant top-up. This policy controls only reserve purchases and initial
manual funding through their existing rails. Existing card gross/fee/net
and historical manual proof rules remain unchanged: the USD legacy rate
is 250 basis points, card limits USD 10–10,000, and manual legacy funding
retains its existing positive-amount rule. Non-USD funding does not adopt
USD reviewed limits or a new exchange rate. No new fee is live by installing
the code or approving a draft; existing operational release gate and
independent effective policy review remain necessary.

Card purchase review reads the current scoped reserve policy. The request
must agree with the exact version, fee and issuable amount before creating
a reviewed PaymentIntent. Immutable purchase records preserve earlier
terms and replay without re-pricing; a different amount/currency/operator
or reviewed fee is rejected before a new provider action. Confirmation
still verifies the existing provider intent and posts the reserve only
after the exact successful amount and currency. A mismatched reserve
currency fails closed rather than crediting mixed denominations.

Reviewed USD manual funding must first obtain an exact durable no-payment
quote. The operator reviews fee and net, and the same request ID replays
only those terms. The quote identifies the authenticated operator and
restaurant, has a 24-hour eligible transfer window, and can bind only
one exact amount/currency proof submission even after a tariff changes.
Expired quotes are available for proof recovery (not for fresh transfers).
A quote is not a transfer receipt, bank statement, reserve credit or payment
authorization. Legacy already-submitted proofs retain the legacy rate; the
migration does not retrospectively confirm them.

The maker must independently inspect the underlying transfer evidence,
including actual exact amount/currency and timestamp, and queue approval
with the quote ID, fee/net and verified transfer timestamp. A different
checker must independently enter the same exact verified timestamp before
the existing fresh-step-up dual approval executor can credit the reserve.
The executor and DB guard verify the immutable quote binding and eligible
window. If the transfer cannot be independently verified or falls outside
the original window, funds remain uncredited for manual reconciliation:
the system never applies a new price to the earlier transfer or silently
waives a fee. No automatic provider verification of a manual bank
transfer is asserted. The evidence retrieval uses the existing private
proof route and finance grants.

Tests use synthetic provider data and exact disposable PostgreSQL-compatible
schema, not real transfers. Review approval only establishes software terms
and the authorized future path; no actual activation or payment is performed.
