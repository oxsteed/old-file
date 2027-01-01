# Haiti pilot planning worksheet (non-monetary)

The independent super-administrator pricing workspace contains seven editable,
versioned planning entries for Haiti. Suggested amounts are unapproved
illustrations returned by the server, not seeded live rates:

| Planning entry | Exact unit | Suggested range |
| --- | --- | --- |
| Standalone dock | HTG centimes / visit | 10000–10000 |
| Pick and pack | HTG centimes / order | 3000–7500 |
| Powered workstation | HTG centimes / hour | 20000–40000 |
| Procurement service fee | basis points | 0–200 |
| Packaging markup | basis points | 0–0 |
| Labor markup | basis points | 0–0 |
| Credit physical print markup | basis points | 0–0 |

The actual-cost rows deliberately constrain markup to zero, not actual
expense to zero: a packaging purchase, employee wage or printing cost still
requires independently verified cost evidence. A powered workstation rate
does not assert equipment availability. A dock or order price must not be
substituted for canonical per-unit, per-LPN, or already-included services.

A super-admin creates an exact draft with a unique operation ID and current
sensitive step-up; a different eligible super-admin independently reviews
the latest revision for that service using fresh step-up. Older proposals,
superseded drafts, amounts, units and authorship cannot be edited or removed.
Lost-response retries return the exact existing result; changes to the same
request ID conflict. The DB validates each component and revision, prohibits
delete/truncate and permits only a single independent review of the latest
draft. List returns the latest 20 revisions per service, including unreviewed
and reviewed historical records. No customer data, quote data, payment
references, JSON blobs, free-text or financial account identifiers are stored.
Opaque actor UUIDs are retained with the review audit without an account
deletion foreign-key blocker.

"Reviewed planning only" never means a tariff is activated. The worksheet
cannot alter canonical WMS meter/rental pricing, merchant fee proposals,
supplier+FX procurement accounting, Credit fee schedules, Mail or any
existing accepted transaction. Its route and service have no journal,
payment, quote or operational rate writer. Actual charging requires separate
approved executable policy/rates and transaction-specific authorization.
The marketplace and procurement simulations remain preview-only, pending
the independently approved tax, signed reciprocal fee/refund and settlement
contracts. Real supported rates are configured in their existing canonical
editors.
