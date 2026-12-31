# Hub refundable rental deposits

This operational capability is off by default. New deposit-bearing quotes,
policy provisioning and deposit authorizations require the existing Hub
operational/WMS gates plus `OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED=true`. Existing
payer obligations, claims, disputes, review and protective releases remain
accessible when new intake is paused. Deduction still requires the canonical
Credit rail to be enabled, legally eligible participant/approval and wallet.

## Exact terms and liability

An independently approved rate/custody/resource can have one immutable HTG
deposit amount, configured by a reauthenticated global superadministrator
**before any reservation on that rate/resource**. No retroactive change.
Rate acceptance on the same restricted warehouse connection displays separate
`depositMinor` and `depositRequired`; a required deposit must be explicitly
acknowledged with `acceptedDepositMinor` when reserving. Reservation itself
does not take money. The original payer explicitly authorizes the exact deposit
separately. No policy means verified zero; if an existing deposit policy is
present while deposits are paused, a new quote/reservation refuses rather than
omitting the deposit.

Deposit principal is not a rental purchase, platform revenue, operator payable,
or new credit issuance. It remains part of the original customer's safeguarded
wallet liability and is segregated via the canonical non-expiring
`oxsteed_credit_reservations` source of truth and `reserved_cents`. The exact
partner, agreement, participant and reservation are pinned; the canonical
global and agreement spend envelopes include active deposit reserves.
Confirmation and occupancy are independently guarded in PostgreSQL by exact
active reservation proof. No rolling 24-hour authorization or automatic debit.

## Return and independently reviewed deduction

The original payer can see and dispute their own deposit while intake is paused
(`/logistics/warehousing?hubObligations=1`). The operator with the current
scoped capacity-release grant can file a capped claim during actual occupancy,
before its physical release. Only a controlled reason and SHA-256 digest of
underlying evidence are retained; the digest is **not itself evidence or an
uploaded attachment**. Underlying authorized evidence is reviewed manually by
the independent reviewer outside this digest-only record; do not approve if
unavailable. The exact digest and explicit evidence-reviewed attestation bind
positive decisions. Scope is verified again on every service action.

A claim permits a customer dispute, not automatic forfeiture. A positive
undisputed decision requires the exact canonical claim notice to have a
recorded read state at least 48 hours earlier plus the independent reviewer's
explicit customer-notice verification. A recorded read is not proof that a
human read the notice; the reviewer must independently establish opportunity.
A muted/unread/absent notice cannot establish the response window; actual
customer dispute remains sufficient. Claim, dispute, review, full release and
deduction notices are transactional in-app records for the scoped payer and
active operator owner, honoring the existing master and per-type opt-outs.

All positive deductions require a separate global financial superadministrator,
different from claimant, payer, reviewer and scoped operator. The approved
amount is capped by claim and original deposit. The canonical reserve is released
and the exact independent-admin purchase is posted to the pinned authorized
rental partner in **one transaction**; the remainder becomes spendable again.
An invalid rail, changed partner/agreement, missing funding proof or failed
journal rolls back both release and posting. No party receives a deduction
before canonical posted journal proof. Full no-claim terminal refunds (including
cancelled or expired rental) and zero decisions may be released via the
protective refund action or fenced reconciliation worker; no payout/provider
action is involved. An unresolved or positive claim remains reserved for review.

The merchant statement separates outstanding deposit reservation (not an expense)
from exact posted net deduction (an expense); incomplete or disputed proof
blocks a false profitability claim. Native synthetic tests exercise the actual
restricted rental and canonical financial entry points, not real customer
funding, physical damage, proof upload or real-world payouts.
