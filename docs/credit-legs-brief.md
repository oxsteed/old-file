# Credit legs checkpoint brief (2026-12-19)

Emile approved by exact name 2026-12-19: fresh worktree
`credit-legs-2026-12-19`. Base verified firsthand: backup
`9cf7f5a8d`, default `old-files-claude` `5918a8e2a`. No deploy, no
live money activation. Quality and long-term stability over speed.
Money fails closed.

Long-term system: `server/services/creditLegsService.js` is the one
home for the parked Credit legs from the cashback handoffs (printed
no-phone claim codes, Creole voice, liquidity forecasting, mystery
transactions, retail seller Credit payout, Credit-rail refund
clawback, tender exclusions), on top of the existing station
inventory, wallet journal, bonus tender, and clawback systems. No
new money rail is invented where a settlement path does not exist.

Smallest safe checkpoint, per leg:

- Claim codes (real build): an active station owner issues a printed
  claim code only by debiting prepaid station inventory into escrow
  (balance minus reservations), at par, inside the station daily
  cap. Only the code hash is stored; the code is shown once. A
  signed-in customer who is not the station owner redeems it once
  with their station PIN; the wallet is credited from treasury in
  the same transaction that marks the code redeemed, inside the
  customer daily cap and the cash-in restriction gate. Cancel and
  expiry return the escrow to station inventory. Idempotent issue;
  a replay never re-shows the code.
- Creole voice: assisted mode requests a Haitian Creole voice
  (`ht-HT`, never `fr-HT`), picks a matching device voice when one
  exists, and says honestly in the UI when the device has no Creole
  voice instead of silently speaking Creole text with a French
  voice. No bundled voice model is claimed.
- Liquidity forecasting (read model): admin forecast per station and
  currency from real inventory and the trailing 28 days of completed
  cash-in/cash-out and claim issue/return flow: net daily outflow, days of cover,
  and a risk band. No history means `unknown`, never an invented
  forecast. Exact inventory stays admin-only.
- Mystery program (registry): admin schedules a mystery check for a
  station and records the outcome (par pricing, receipt, PIN
  handling, availability honesty). A failed outcome flags the
  station for review through the existing AML flag queue; it never
  auto-suspends and never moves money.
- Retail seller payout (read model, fail closed): per-seller payable
  from paid marketplace orders (line totals for that seller, order
  refund share, platform fee known or unknown). There is still no
  retail seller settlement rail and the retail platform fee is
  honestly zero or unknown, so the payout state is
  `rail_not_available` and no payout or boost is promised or paid.
- Credit-rail refund clawback (gate): `job_credit_payments` gains
  `refunded_minor`; `reconcileJobRefund` and the cashback sweep now
  read the Credit rail as well as the Stripe payments row, so any
  future Credit refund executor that stamps the refunded amount gets
  the same cumulative bonus clawback, tender restore, and top-up
  reversal. The refund executor itself (dual-approval money
  movement from helper payable back to the payer) stays parked.
- Tender exclusions (one policy): `bonusTenderService` owns the
  exclusion registry (offline/cash jobs, food pay-at-restaurant and
  direct payment, guest checkout, kiosk, impersonated session,
  FX-converted job Credit, change-order repricing, in-person bonus
  spend, partial refund of a bonus-only retail order). Quote returns
  the exclusion reason with amount zero; spend refuses an excluded
  context. Call sites pass their context instead of each re-deciding.

Deletes: the `fr-HT` speech-language substitution, the scattered
tender-exclusion decisions with no shared registry, and the
Stripe-only refund reconcile blind spot for Credit-rail jobs.

Parked, named: retail seller settlement rail and payout boost
(needs a real commission/payout model decision), Credit-rail job
refund executor (dual-approval money movement), bundled Creole
voice model, signage/solar kits, mystery auto-suspension, liquidity
float auto-top-up, claim-code cash-out (codes redeem to a wallet
only, never straight to cash).

Gate: `server/__tests__/creditLegs.test.js` (claim-code format and
hashing, liquidity forecast math, tender exclusion policy, mystery
outcome validation, retail payable math, wiring scans, locale
parity for new keys), full server suite, client `build:ci`, growth
instrumentation check, i18n verify, CI on the exact PR head.

Decisions (flippable): D-2373 claim codes escrow from inventory,
PIN-bound single-use redemption, 90-day expiry back to inventory;
D-2374 Creole voice is `ht-HT` with honest no-voice state; D-2375
liquidity forecast is a 28-day read model, unknown without history;
D-2376 mystery checks flag for review, never auto-suspend; D-2377
retail seller payable is a read model with no payout promise while
no settlement rail exists; D-2378 Credit-rail refunds reconcile
through the same clawback once stamped; D-2379 tender exclusions
live in one registry enforced at quote and spend.
