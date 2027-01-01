# Job cancellation fee planning

The operational pricing administrator can draft and independently review exact
cancellation caps for each existing currency entry, the percentage cap on an
accepted bid, and the early/middle/late windows and tier percentages.
The initial editable values are the actual historic schedule: 10% of the bid,
limited by the existing per-currency minor-unit cap, 0% at 72+ hours, 50% at
24–72 hours and 100% below 24 hours. An unset schedule has no fee. No FX rate
or currency precision is invented; zero cap values explicitly disable the
hypothetical fee. Other valid currencies retain the existing safe exponent-aware
fallback in the calculator.

Planning inputs use exact accepted bid minor units, ISO currency and hours to
start. Half-up rounding remains the historic positive-minor-unit convention,
implemented with integer arithmetic. Monotonic timing/percentage rules prevent
contradictory tiers. Each preview can be associated with the immutable policy
revision and echoes its exact reviewed terms and calculated hypothetical fee.
Only the existing USD registry job percentage is modeled as a possible
platform share; actual provider expense and net helper amount are unknown and
are deliberately not invented.

**This domain is planning-only.** Reviewing a proposal must not activate it
as an accepted bid fee or turn it into a provider request. Historical/default
acceptance and cancellation behavior is unchanged, including the
December 19, 2026 announced correction fence. No accepted bid is retroactively
repriced, no cancellation is blocked merely by a planning proposal, and the
calculator does not report that any real fee was charged or waived.

The current collection path is not suitable for activating these proposals:
cancellationFeeService.js uses USD for charge and transfer, while job
acceptance can use other currencies or Credit. The existing
cancellation_fees.stripe_fee_cents is an estimated, non-null split field,
and the existing charge creation does not establish durable charge
idempotency or a pending state for verified provider balance-transaction cost.
Changing this from an estimate to verified actual cost requires a
currency/rail-aware collection and settlement contract, durable provider
charge evidence and exactly-once fee recording and transfer, reconciliation
when processor evidence is delayed, and explicit customer agreement to the
new immutable terms at acceptance. Do not invent a 2.2% processor charge or
switch a Credit/non-USD fee into USD. No provider is called by this calculator.

Regression coverage tests every existing currency cap default, representative
zero/three/two-decimal currencies, exact timing boundaries and zero caps,
malformed input, maximum bounded integer amount, historical stored cap and
the announced effective-date fence. Activation refusal is also covered by
the generic operational-policy tests.
