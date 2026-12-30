# Offline cash after drawer close (PO5)

The POS may queue a network-interrupted **confirmed cash tender** only after
the server has created and priced the order. Reviewing a ticket while offline
does not create a cash sale. Its ticket remains open. Normal online replay
uses the same order, cashier and payment idempotency key, never a newly priced
order.

If that drawer closes before the confirmed tender is recorded, a manager can
review the oldest held sale in POS → Late cash corrections. The manager must
verify the server's original count, expected cash, overage, previously applied
corrections and the exact already-paid sale. This is only available with the
original drawer currency, same restaurant/store, exact order and cashier,
stable payment key and sufficient **unallocated positive cash overage**, when
no other tender exists. Both attestations are required; refresh after any
change to the evidence. Two corrections cannot consume the same overage.

A successful confirmation appends an immutable correction and records a cash
settlement without assigning the payment to any drawer. It does not collect
money, call a payment provider, print or fabricate a receipt, fire the kitchen
ticket, or modify the original shift's count, expected total or variance.
A duplicate confirmation returns the original correction; the sale is released
from the device outbox only on matching server acknowledgement.

The manager-only correction history identifies the exact order, historical
drawer, original cashier, recording manager, payment, money, count evidence,
reason and correction timestamp. The shift API additionally exposes
`late_cash_correction_cents` and `late_cash_correction_count` as **separate**
fields; never combine them with historic drawer `payments_cents` or count.
Finance can distinguish already-counted corrections from new physical cash.

Legacy records without an authoritative existing order, original actor,
confirmed cash tender and exact currency cannot be automatically posted or
corrected. A legacy record can still be released if the existing receipt
verification endpoint finds an exact original tender. Otherwise keep it held
for further evidence; no guess, replacement order, second charge or fabricated
receipt. Closed drawers with missing count metadata, no original currency or
insufficient positive overage are also ineligible.
