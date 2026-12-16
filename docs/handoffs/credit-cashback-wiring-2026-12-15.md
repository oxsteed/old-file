# Credit cashback vertical wiring handoff (2026-12-15)

Quality and long-term stability over speed. Money fails closed.
Spec: docs/oxsteed-credit-cashback-spec.md. Foundation handoff:
docs/handoffs/credit-cashback-stations-2026-12-15.md.
Decisions D-2223 to D-2242. Everything default ON, kill switch ships ON
and stops earning, tender, stations, circles, boosts.

| Area | Status | Where |
|---|---|---|
| Earn core | built | creditCashbackService earn: merchant boost issues at zero platform commission, durable zero-earn events with reason, replay returns recorded outcome |
| Bonus restore | built | restoreSpentBonus cumulative target, exact-lot allocations, expired lots restore to new vested restore lot |
| Notifications | built | credit_bonus_earned/vested/expiring/clawed five locales, worker notifies vest + expiry warnings |
| Jobs earn | built | jobCashbackService: captured Stripe/Credit rails only, payer earns, net platform fee commission, offline cash_paid zero, related-party zero, vest completion+3d, sweep backfill 30d |
| Jobs refund | built | paymentRefundService settle + lost chargeback: cumulative clawback, bonus tender restore, top-up reversal, notify; sweep reconcile |
| Jobs payout boost | built | Credit capture helper net 2%, payout-boost:job:<id>, Stripe payouts none |
| Food earn | built | foodCashbackService all completion writers + sweep; base subtotal-discount-bonus, POS cash share subtracted, cash/comped zero, guest skip, vest +1d |
| Retail earn | built | retailCashbackService at paid all writers + sweep; any related seller zeroes, merchant boost single-seller only, vest +14d |
| Commission honesty | built | food_orders/marketplace_orders platform_fee_cents persisted from actually charged application fee; food card fee from verified PaymentIntent, retail 0 (no application fee charged), legacy NULL unknown. Food/retail platform cashback is zero until a real platform commission exists; merchant boosts live. Never invented |
| Food/retail refund | built | all food refund executors + counter sweep; retail settleRefund; cumulative clawback + restore + notify |
| Bonus tender | built | bonusTenderService default-on opt-out, server caps, jobs/food/retail checkout, merchant settlement topped up in full (treasury journal / Stripe Transfer), abandon/cancel/expiry restore, full-bonus retail settles locally |
| Preview/receipt | built | jobs rail chooser, food quote, retail session previews with real rate, hide zero; payer-only receipt lines jobs/food/retail, five locales |
| Payout setup UI | built | HelperPayoutsPage + restaurant panel honest Credit payout boost line |
| Float/bond | built | bond escrow collected/released/forfeited states, float limits capped at collected bond FX-converted, draw journal liability, repay path, one active line per station/currency |
| Station hardening | built | reservation own-hold, circle payout actor, atomic PIN/agent-code attempts, self-station blocked, per-customer cap lock, reversed excluded |
| FX | built | admin posted rates, public rates, exponent-correct convert quote with spread; no seeded rate, absent HTG/USD fails closed |
| Master wholesale | built | validated master + consent, wallet-funded wholesale, sub-agent list, register picker |
| Volume bonus | built | monthly job net cash-in, unique station/month/currency, admin run/report |
| Help/FAQ | built | cashback + stations items five locales |

## Parked honestly

- Tender not offered: offline/cash jobs; food pay_at_restaurant and
  direct_payment; guest checkout; kiosk; impersonated sessions;
  FX-converted job Credit payments; job change-order repricing beyond
  preserving spent bonus; partial refunds of bonus-only retail orders
  (409, full refund settles); in-person bonus spend.
- No Credit-rail job refund path exists in code; when one lands it must
  call the same clawback (D-2226).
- Retail seller Credit payout path does not exist; payout boost hook
  waits for it. Restaurant fiat payouts earn no boost.
- POS split child platform fee unknown (NULL): platform zero, merchant
  boost possible.
- Creole voice model, signage/solar kits, no-phone claim codes,
  mystery transactions, liquidity forecasting: parked, operations or
  follow-up design.

## Tests

Slice suites: creditCashbackStations unit+DB 25/25; jobCashback 19/19;
foodRetailCashback 17/17; bonusTender combined 13 suites 155 tests +
7 suites 95 tests; creditStationsFollowups + stations 35 tests.
verify:i18n and growth instrumentation clean in slices. CI on the PR
exact head is the full-suite and client build gate.

## Open decisions

1. Food/retail platform commission model: platform cashback stays zero
   there until a real commission is charged and persisted; merchant
   boosts carry those verticals meanwhile. Flippable by setting a real
   fee (FOOD_CARD_FEE_BPS) or adding a retail application fee.
2. Volume bonus default 50 bps with shipped default cap 500 major units per owner/currency/month; config NULL means that default, never uncapped (D-2247, period order D-2248).
3. Bond reduction rule drawn+limits, stricter than max (D-2236).
4. FX: an admin must post real HTG/USD rates before conversion or
   cross-currency float works; absent rate fails closed (D-2238).
5. Vest delays jobs 3d, food 1d, retail 14d in config (flippable).

## Second-pass fix round (head 5cb7cbdb5 review, 10 HIGH)

Quality over speed, money fails closed. All 10 HIGH fixed with
regression tests: (1) adjustForRefund cumulative recorded claw/offset,
replay idempotent incl merchant escrow; (2) reserved food/POS metadata
stripped at create; (3) restored spend replays net live tender only;
(4) stale intent sweep restores Stripe-verified canceled only, order
creation verifies intent/allocation; (5) cancelled-food sweep respects
prep-fee refund counter; (6) bonus-only marketplace refund dual
approval + status whitelist; (7) food top-up reversal order-independent
cumulative; (8) refund sweeps scan unrestored allocations; (9) station
idempotency keys hashed past 160 chars, replay without prior station
transaction aborts; (10) volume bonus net of cash-out/reversals,
related/provisional excluded, per-owner aggregate, default cap 500
major units (NULL no longer uncapped, supersedes D-2240 cap wording).
MED fixed: external Stripe refund/dispute claw food/retail, payout
boost related-party/vertical gates and food base excl tax/tip, boost
durable retry outcomes, split-ticket metadata, job commission prorate,
restore-lot claw lineage, terminal zero replay D-2243, top-up reversal
locks, legacy rail impersonated/currency, change-order below bonus
refused, abandon/cancel completable guards, concurrent food intent,
preview excludes bonus-paid portion, currency-aware velocity/boost caps (station AML caps were still currency-blind then; fixed D-2248), legacy float
liability backfill (migration 20261216180000, auto on draw/repay,
sweep exported, no admin route yet), FX margin freeze on rate move.
Parked: refund.created/updated not separately applied (charge.refunded
cumulative authoritative); proportional bonus split on unpaid POS split;
partial bonus-only retail refunds 409; change-order partial bonus
restore refused instead; volume rows with NULL customer (legacy inserts only); master-wholesale
colliding-key dedicated DB test (shared helper tested via buy/draw/repay).
Open decisions unchanged except volume cap default above; D-2243..D-2246
recorded.

## Second re-review fix round 2, slice A (station/volume/journal)

Quality over speed, money fails closed. Volume bonus periods must
run in chronological order per owner/currency: an earlier period
run after a later one pays nothing and reports
station_volume_period_out_of_order. Crafted short keys spelling
the hashed journal form are hashed again and cannot replay a long
key's leg; circle and boost wallet legs abort on journal replay
with no matching record. Station AML daily caps are currency-aware
per currency (exponent-scaled scalars, per-currency map overrides).
Margin-frozen float lines reopen automatically when limits fit the
bond again, plus an audited admin unfreeze. Legacy float liability
backfill runs in the 15-minute credit worker and an admin route.
Decision D-2248.

## Second re-review fix round 2, slices B and C (restore lock, money-leg retire)

Quality over speed, money fails closed. Slice B: spend and restore
share a per-reference advisory lock with allocations FOR UPDATE;
replay re-caps at the current quote/bid and restores the excess in
the same transaction; a stale hire-failed restore after a successful
re-hire skips without a terminal event so a later cancel restore
still executes. Restore lots inherit only the offset share of the
original claw, capped at the original offset, so partial claw plus
expiry plus restore cannot over-claw. Earn velocity serializes per
user/currency. Cancelled-food sweep effective refund is the max of
canonical counter, admin-only counter, and settled POS refunds;
failed payment status full-restores; prep-fee refunded-status orders
top up and reverse the refunded share instead of stranding the
restaurant share. Every sweep scan stamps attempts and orders
least-recently-attempted first, so a stuck head row cannot starve
the batch. Change-order capture target subtracts promo discount;
job commission prorates on both real capture paths.

Slice C: no bonus restore against a still-payable money leg. Food
customer/kitchen/admin cancels, cancelled and stale-intent sweeps,
abandoned complete-unpaid sessions, rail-switch, job cancel and
cancelled-job sweep, and retail cancelled sweep all expire or
cancel and Stripe-verify the session/intent/release BEFORE restore;
unverifiable withholds the restore for sweep retry. Stale card
intents unpaid past 24 hours are canceled by the sweep, verified,
atomically claimed, then restored; processing and succeeded are
never restored. Retail unusable-intent restore gates on the retired
order bonus, not the fresh quote. Top-up reversal locks are bounded
in-process with a single threaded client, no nested pool acquisition.
Stripe top-up attempts stamp before the call and reconcile by
metadata past the idempotency horizon; unprovable reconcile fails
closed to manual reconciliation.

Parked honestly: paid-after-cancel charge needs automatic refund
reconciliation (order never marked paid, restore withheld, loud
log); pre-existing Stripe refund executors still rely on local rows
plus 24h idempotency; stale succeeded card intent with no order has
no refund/operator path; card-intent crash before the intent row
persists relies on same-key retry; cross-currency AML aggregation
not invented (per-currency caps, D-2248). Earlier parks stand:
partial bonus-only retail refunds 409, change-order partial bonus
restore refused, proportional bonus split on unpaid POS split.

## Fix round 3 (head 06a6a4760 re-review: 1 HIGH, MED1 unfreeze, MED2-8)

Quality over speed, money fails closed. HIGH fixed: rail switch
stamped payments canceled before Stripe verification and the sweep
skipped canceled rows, restoring bonus against a still-capturable
authorization. Now bonusLegRetirePending stamps in the switch
transaction for every released leg (bonus or not, full live-status
set), bonusLegRetiredVerified only after verification, and
releaseJobMoneyLegs Stripe-verifies unverified canceled/refunded
rows before restore (verify-first, succeeded refuses, platform-hold
refund replayed under its original key with succeeded status
required, unknown statuses and live-without-intent fail closed).
Pending-leg and rail-pending sweeps rotate and never abort the batch.
Regression tests creditWiringFix3 (6) plus duplicate-frozen DB test.

MED1 unfreeze deadlock fixed: one reopen per currency, superseded
undrawn frozen lines closed, drawn frozen never bypassed or closed,
frozen_reason migration 20261216190000 (only margin auto-reopens).
MED fixed: volume unclosed-period refusal, suspended/forfeited/drawn
hold, chronological catch-up worker, AML gross reversed legs,
async-payment-failed retire gate, completeCheckout conditional
update, abandoned sweep rotation, cancelled stamp only on proven
restore/reversal, POS effective refund in top-up ensure/scan,
retail refund grouping per order, expired/forfeited spent-share
claw, hashed restore keys, global lot-id lock order, top-up attempt
stamp fail-closed with effective stamp, platform-hold refund status
in settlement, bonusTopUpLock destroy-on-unlock-failure with bounded
queue/timeouts, change-order zero capture target refusal. D-2249.

Parked honestly (corrected): paid-cancelled / succeeded-no-order
legs still have no durable reconciliation queue or automatic refund
executor (restore withheld, loud log, sweep retry); food card
reserve with no persisted intent row has no allocation backstop
scan; food refund scan has no proven-done marker and can consume
slots for 30 days; Stripe top-up attempt does not pin destination
and adopted transfer/reversal verification plus pagination-exhausted
manual queue are not built; a volume period earlier than an already
paid later period remains out-of-order refused (catch-up prevents
new occurrences, no admin override invented). Earlier parks stand.

## Fix round 4 (head 36e798055 re-review)

Quality over speed, money fails closed. Handback double charge:
pending platform-hold refund aborts hand-back retryable (job stays
hired, payment stays authorized, same idempotency key on retry);
hand-back bonus stamp re-binds by forced replay on re-hire at any
quote including zero/opt-out, ineligible re-hire restores and clears
the stamp. Unfreeze drawn duplicate: active currencies seeded,
drawn-first reopen, duplicate stays frozen and reported, no
unique-index abort. Exposure dedup: winner limit plus non-winner
drawn debt per currency; bond reduction compares against effective
limits only. Forfeit relabel: already-frozen lines relabel to
forfeit in-transaction plus migration 20261216200000 backfill.
Volume hold forfeit: durable held entitlement rows reserve
eligibility/cap and pay their snapshot after later periods;
catch-up scans held periods of any age. Async failed scan and
webhook strand: failed-payment sweep scan retire-then-restore with
webhook-reason idempotency, webhook re-drives failed orders and
throws on unverifiable leg / null restore. POS fail open: top-up
POS refund read throws instead of defaulting to zero. D-2250.

Parked honestly: paid-leg async failure still relies on the
succeeded webhook flipping the order paid (no durable paid
reconciliation queue, earlier park stands); held volume
entitlements have no forfeiture deadline while a station never
clears; completed-order async failure is excluded from the webhook
update and the failed scan (complete-unpaid override path, needs a
deliberate decision). Earlier parks stand.

## Fix round 5 (head 391994b02 re-review)

Quality and long-term stability over speed, money fails closed.
HIGH handback sweep double restore fixed: a verified pre-capture
platform-hold release (hand-back, no-show, cancel, rail switch) is
marked bonusLegRetiredVerified immediately at release and again in
hand-back phase 3, and release refunds are excluded from refund
reconcile, the refund sweep, earn source selection, the earn sweep,
and releaseJobMoneyLegs fraction restore. Legacy unmarked hand-back
and no-show releases are inferred narrowly (platform_hold, never
captured, full refund, refunded within one hour of the hand-back or
no-show record) in the runtime predicate and backfilled by migration
20261216210000. A genuine captured-then-refunded payment and a lost
dispute still reconcile. No-show close now restores bonus tender
explicitly, with the cancelled/no-show sweep as backstop, instead of
relying on the sweep misreading the release refund. Regression tests
cover sweep before re-hire, sweep after re-hire, post-earn sweep,
genuine captured refund, and legacy offline re-hire earning zero.

Volume held reversal and stranding fixed: held groups seed from held
rows even when current period net has no row, held stations process
before rowless siblings, exhausted-sibling and out-of-order breaks
became continues, and held payment no longer double-subtracts the
reservation from sibling eligibility or cap. Under the per-owner
lock a held snapshot revalidates against current station period net
and cumulative owner eligibility; partial reversal or related-party
reclassification shrinks volume and bonus at the held rate, full
shrink voids the row with station_volume_held_void_shrunk instead of
deleting it, and void is excluded from every eligibility, cap, and
later-period sum so the reservation frees. Tests cover reversal
before held creation, partial reversal after held creation, full
reversal voiding a held-only group and freeing a later period, an
exhausted sibling beside a held station, and a void freeing a
lower-sorted sibling in the same run.

MED fixed: a hand-back refund initiated before scheduled start may
finish on retry after start instead of stranding accepted; forfeit
and legacy undrawn frozen float limits count only on manual
unfreeze, while drawn debt and margin freezes still count, and zero
foreign-currency exposure needs no FX rate; cashback kill-switch
paused stamped re-hire restores and clears the stamp and proceeds at
full cash; the checkout-not-paid webhook settles the QR leg before
throwing a recorded food restore error for Stripe redelivery;
acceptance schema guard probes all three bonus columns; held volume
audit metadata records the held rate. D-2251.

Parked honestly: rows already damaged by a pre-fix release-restore
need an ops audit and a deliberate repair decision, with no automatic
clawback of bonus a customer may have re-spent; reconcile reads only
the latest refunded payment row, so split refunds across rows can
under-claw; applyChargeRefund can overwrite payment_hold_status
released to refunded; the failed-payment scan can retry paid-leg
orders as ops noise; the forfeit relabel backfill cannot safely
identify rebonded stations; a held reduction after a later period
paid cannot top up already-paid stations or reallocate to a rowless
earlier sibling without double-spending eligibility; bind side
effects still precede some later hire validation, money-safe but not
atomic in presentation. Earlier parks stand.

## Fix round 6 (head cabe0528a re-review)

Quality and long-term stability over speed. Money fails closed.
Food session race fixed: conditional stamp on still-payable
order, expire-on-lose without returning the URL, non-open/paid
mint rejected, session expiry stamped; customer cancel locks
the row and merges the counter delta; POS refuses beside an
open session and available subtracts bonus/Stripe-paid;
abandoned sweep excludes POS-paid; payment_failed identity and
transition guards; connected-account food session events route
to paid/expired/async handlers; top-up allocation check.
Job retire gate fixed: pending-leg sweep verify-pending-only
(replacement leg untouched), classify surfaces retire-pending
terminal legs, no-show restore gated, stamped re-hire refuses
while pending, replacement intent binds net unrestored tender,
no_show/closed terminal guard, superseded refund excluded,
legacy inference bounded and rail-switch arm added, hand-back
marker cleared and phase-3 refusal reconciles. Marker deletion
parenthesized (precedence bug: it never cleared before).
Circles fixed: rotation by fewest payouts past round one,
expectedCycle/expectedAmountMinor binding, member terms view,
close with current-cycle refunds (creator/admin anytime,
member after deadline), create validation. D-2252.
Regression suite creditWiringFix6.db (4 tests: 7-cycle
rotation + payout replay, deadline close refund, pending-leg
verify-only with replacement hold held, superseded refund).

Parked honestly: paid-after-cancel automatic refund queue
(earlier park stands; mint-after-restore is now prevented, a
session paid before retire still needs reconciliation);
circle invite/consent acceptance and creator-first position
policy (close/refund is the exit, consent UX is a product
follow-up); POS partial-then-session remainder settlement is
refused beside an open session rather than netted; earlier
parks stand.

## Fix round 7 (head 7f4b916be re-review)

Quality and long-term stability over speed. Money fails closed.
Food slice A: shared global payable calculation under order lock
(net unrestored bonus, POS aggregates incl pending refunds,
non-POS prepaid by canonical mode, live session); Terminal and
offline POS refuse beside session/paid/comped/over balance,
capture gates order state; Checkout mint/resume/replay refuse
beside POS pending/net; split/merge/void gates; expiry, failed,
abandoned, cancelled sweeps withhold restore beside POS
pending/net, cancelled sweep retires session first and restores
remainder; POS refunds gross-equivalent, pending-aware,
charge.refunded promotes pending rows, monotonic refund status;
Terminal webhooks POS-first; reconcile global monotonic, status
read pure. Tests creditWiringFix7A 23/23 unit interleavings.
Jobs slice B: rail-switch precedence parenthesized; second
switch/intent/bind/change-order/reauth refuse 409 while
retire/restore pending; rail-pending sweep verify-only any rail;
createPaymentIntent rail/status/lock/net-bind/reuse verified;
one locked jobBonusNet helper for intent, switch-to-Credit,
capture top-up, change order, reauth; webhook resurrection
closed, retire markers stripped on replacement, verified arm
terminal; switch unwind refuses captured/confirmed money,
collateral exactly once; pending marker clears when proven;
canonical payment-hold-release key. Tests fix7B 7 unit + 13 DB.
Circles slice C: contribution key namespace contrib:sha256,
payout kind/circle/cycle validation, refund conflict verify,
cycle-bound replay, create idempotency; consent forming/invited,
unanimous accept activates, decline blocks, 14-day expiry,
eligibility and block checks, terms disclosed; creator last,
creator close gate after first payout; GET /circles, member
search, six notifications, five-locale UI, migration
20261216230000 grandfathering active circles. Tests fix7C DB
15/15, existing circle suites updated and green. D-2253, D-2254.

Parked honestly: fresh bonus spend after full restore replays
zero (epoch-versioning is its own change); food session guard
stamped expiry without Stripe verify in POS lock (liveness);
sweep windows not widened; legacy stamp without allocations
still tops up; cancel withholds beside POS pending/net rather
than inline Terminal cancel/POS refund, blocked offline money
in reconciliation without automatic refund; split/merge refuse
failed Stripe intents too; switch post-commit release outside
job lock covered by pending marker and gate. Earlier parks stand.

## Fix round 8 (head ffe39e45e re-review)

Quality and long-term stability over speed. Money fails closed.
F1 food: shared payable gate now derives restore-pending from
allocations (failed payment full tender, refund cumulative
fraction, gross from max of counter and POS gross-equivalent);
POS collect (manual all tenders, Terminal create/replay/capture,
offline permit) and session mint refuse 409
bonus_restore_pending while pending, refunds stay open,
collection resumes at recomputed balance after restore lands.
Webhook and status-sync failed flips re-check POS activity
inside the UPDATE so fail-plus-restore is atomic against
counter settlement. Offline lease flags restore-pending.
Tests creditWiringFix8A 9 interleavings both orders.
J1 jobs: bonus bind takes the spend/restore reference lock
(job row, then reference, then allocation rows) before reading
net, held to caller commit; excess-cap restore runs inside the
bind transaction; capture top-up binds and stamps on the caller
client, fixing a pool stamp hang under the completion payment
lock. J2: settle and capture re-read the payment FOR UPDATE
and refuse 409 payment_hold_refunded for refunded status or
amount, released hold, retire/handback/no-show markers,
pending or succeeded refund attempts, and Stripe charge
amount_refunded (webhook lag); legitimate replay returns prior
result, settle stamps its marker, final update rowCount must
be 1; refund paths take the payment lock; completion locks job
before payment. Tests creditWiringFix8B 6 unit + 8 DB
interleavings (bind vs restore and refund vs settle both
orders, lock blocking proven). D-2255: collect refuses beside
pending restore rather than gross-collecting (sweep withholds
restore beside settled POS money, gross collection would strand
the bonus share); captured hold without settle proof and
settle retry beside its own landed over-hold refund refuse for
reconciliation.

Parked honestly: Terminal capture check-then-act across the
Stripe call without the order lock (under-collects, never
double-pays; lock-across-network needs its own design);
POS-settled pay_now double-subtract in availableCents
(fail-closed, pre-existing fix7 math); bindExistingJobBonus
unlocked net read safe by spend-replay cap; reverseJobBonusTopUp
cumulative under per-job lock; creditRail captured replay
ergonomics. Earlier parks stand.

## Fix round 9 (head 55e14e986 re-review)

Quality and long-term stability over speed. Money fails closed.
HIGH1 food POS phantom: online wallet POS rows recorded gross
while the wallet debited only the cash remainder, so refund
availability included the bonus share and a full POS refund
plus bonus restore created phantom money; comp tender likewise
had cash refund availability. Wallet rows now carry explicit
amountBasis (gross online, cash counter and refund rows, legacy
inferred), payable and refund math is cash-basis, comp is
coverage never refundable cash, wallet refund caps at the cash
debit behind each row. Terminal capture requires succeeded
plus exact amount and currency; partial comp leaves earn base;
refund replay honesty and starts_with prefix lookup.
Tests creditWiringFix9A 11/11 (9 failed pre-fix).
HIGH2 jobs restore after bind: rail-switch pending marker now
stamps inside the switch transaction and clears only after
restore lands; refund reconcile restore and top-up reversal
run under the job lock with live-replacement recheck; full
restores take opt-in job lock with status or offline re-read
held while restores land (cancel finalize, no-show, cancelled
sweep, rail-switch). HIGH3 cancel vs complete: completion
re-reads the job under lock and refuses non-in_progress and
pending price adjustments before money moves; direct capture
refuses cancelled or no-show jobs before Stripe, proven
replays return prior result; cancel locks first and decides
on fresh status. MEDs: change-order, reauthorization, and
Credit auto-release refuse or recheck on non-live jobs.
Tests creditWiringFix9B.db 7/7 interleavings.
HIGH4 retail mixed refund dual approval: queue path reserved
a pending refund row before approval, and the reconciliation
sweep executed it with no approval check, including rejected
refunds; approval amount pinned to the cash leg only while
bonus share also restored. Queue now plans under locks with
no reservation inserted, approval total is cash plus exact
bonus share at par with pins, execution re-checks pins,
reference, maker, and distinct checker under lock, sweep
excludes and cancels reservations tied to non-executed or
rejected approvals, reconcile itself refuses pending dual
approval. Status whitelist paid/processing/completed applies
to cash and mixed refunds; settled replay returns before the
whitelist; currency mismatch fails closed. MEDs: executor
payload trust, cancel bonus restore currency, SQL-routed
mocks. Tests creditWiringFix9C 11/11 (10 failed pre-fix).
D-2256: dual approval for mixed refunds is evaluated and
pinned on total value returned including bonus at par, and
no executable reservation exists before approval.

Parked honestly: gift-card tender refunded as generic cash
and gift-card ledger replay match checks (policy); offline
lease over-limit settle before manager accept (existing
design); wallet reporting gross beside cash refunded
(report-only); admin partial refunds write no POS row
(ledger completeness); top-up reversal target from job stamp
can under-reverse after partial refund and rebind; capture
bind excess tender stranded on completed jobs absent refund
(fail-closed); earn-lot claw beside live replacement applies
while restore withholds; job-lock nested pool clients under
concurrent reconcile bursts; refund notification and maker UI
state cash leg only while checker sees total; tiny partial
refunds floor to 0 bps until cumulative fraction crosses;
second queued approval on same state refuses on pin drift
and refiles; legacy cash-only queued approvals refuse at
execution and refile at true total. Earlier parks stand.

## Fix round 10 (head 7238ff292 re-review, MED1-5)

Quality and long-term stability over speed. Money fails closed.
MED1 handback phantom: hire-time escrow collateral used the
deterministic per-job spend key with no hire epoch, so after a
hand-back released the hold the replacement hire replayed the
terminal hold and rolled back, leaving the reopened job
unhireable on the Stripe rail. Collateral key is now scoped to
the accepted bid and the returned hold must be active before
its pointer stamps. Auto-rejected bid revival compared a
microsecond timestamp through a JS Date and never matched a
real hire; it now compares in SQL. Captured Credit leg beside
a held leg refuses hand-back deterministically.
MED2 station key planting: user-supplied station idempotency
keys were stored raw in a global unique column, so a planted
deterministic key (including the predictable volume-bonus
internal key, station ids being public) blocked another
station or broke its volume run. Stored and journal keys are
now scoped by kind and station with the raw key hashed;
ownership verifies before replay lookup; internal keys moved
to a station-internal namespace; legacy raw rows replay only
for their own station and kind and block nobody else.
Diaspora top-up keys scoped by sender the same way.
MED3 cancelled POS exit: POS refund creation refused on
cancelled orders, stranding settled counter cash and the
bonus restore withheld beside it. Refund is now the exit on
cancelled and voided or refunded tickets while collection
still refuses; partial tender refunded in full restores the
full bonus; pending tender blocks restore on every path;
merchant Refund shows whenever cash-basis refund is
available and Mark Paid hides on cancelled or refunded.
MED4 admin refund double-count (parked in fix9 as ledger
completeness, severity understated): admin wallet and Credit
refunds stamped the counter with no POS row, leaving POS
refund availability able to credit the same cash again.
Admin refunds now record POS refund rows and payable math
caps availability by counter-refunded cash not represented
in POS rows for legacy stamps.
MED5 retail refile history: a rejected approval poisoned
reconciliation of a later approved and executed refile with
the same requestId. Latest matching approval now wins in
the sweep cancel, sweep exclusion, and pending-approval
gate; rejected-only and pending tails still block.
D-2257: station and diaspora idempotency keys are scoped to
their owner entity and kind, internal station keys are not
plantable through user keys, and a cancelled POS ticket's
refund exit is always available for settled cash while
collection stays refused.

Parked honestly: merchant-boost journal key planting class
outside station scope; diaspora mixed-version deploy race
on legacy keys; mixed-leg aggregate POS accounting cannot
always distinguish admin or card legs from POS tender, and
legacy admin-first refunds can under-restore bonus on a
later POS remainder; comp-plus-cash cancelled partial
restores fraction only; capture replay can create a missing
bonus top-up transfer beside a cancelled or no-show job
(gate top-up creation on job status is the next candidate);
comp gross-fraction asymmetry needs a policy call on
whether standing comp counts as value returned; collateral
pointer naming a captured hold and soft-deleted published
job after hand-back strand rather than create money.
Earlier parks stand.

## Fix round 11 (head 168e1e55b re-review)

Quality and long-term stability over speed. Money fails closed.
Slice A admin/POS: no food_orders.payment_mode column exists in
the migrated schema, so mode readers canonicalize metadata with
legacy payment_mode object fallback (shared payable, cashback,
agent), admin refund routing uses the canonical reader instead
of only the nonexistent column, and cashback sweep SQL includes
legacy metadata.payment_mode. Legacy admin partial counter
excess caps POS refund availability with ceil cash-share
rounding. Admin wallet and Credit refunds allocate against
original POS tender rows FIFO under lock before provider money
moves, per-tender refund rows with originalPaymentId,
refunded_amount_cents incremented; uncoverable tenders fail
closed 409 before the provider call; no-tender online Credit
keeps a single row. Admin Credit POS refund insert is verified
insert-or-replay, 409 on mismatch. Tests creditWiringFix11A
15/15 unit (13 failed pre-fix) plus 2/2 DB.
Slice B boost key scope: merchant boost journal keys scoped
boost-op:kind:sha256(kind|owner|entity|raw), create/increase/
decrease/close distinct kinds, cross-owner planting blocks
nobody, same owner/entity/kind/raw retry still aborts with no
double fund or refund, crafted hashed-form raw keys cannot
collide, legacy unscoped rows verifiably ours abort the retry
and planted legacy rows are ignored. Payout boost keys checked
and left system-derived per job/order. Tests creditWiringFix11B
2/2 unit plus 6/6 DB.
Decisions doc tail completed: D-2255, D-2256, D-2257 were in
this handoff but missing from persona-roadmap-decisions.md;
all three plus D-2258 now recorded there.

Parked honestly: agent and kitchen/customer-cancel refund
paths record without tender allocation (counter excess caps
POS side when mode recognized); nonPosSettledCashCents still
rounds refunded cash share; fail-closed admin allocation can
refuse odd legacy alignments with POS refund exit remaining;
mixed-version deploy retry routed to old code for boost keys;
creditStationsFollowups crafted-boost DB test hit shared-DB
issuance limit before boost code, same scenario green in
fix11B DB suite, rerun on fresh DB in coordinator gate.
Earlier parks stand.

## Fix round 12 (head ec25a7af3 re-review)

Quality and long-term stability over speed. Money fails closed.
Slice A admin per-portion provider: fix11 split the POS record
per tender but executed provider as one lump against the latest
debit/purchase while allocation is FIFO earliest, so multi-tender
admin refunds refused large amounts, marked tender1 refunded
while refunding purchase2, and stranded the remainder; wallet
tender by another person could credit order.customer_id. Shared
executeTenderRefundPortions now executes each portion against
its own tender (wallet metadata.customerId, Credit
metadata.creditTransactionId), pre-validates all portions 409
zero money moved, per-portion stamps and refund ids, POS
executors refactored onto it byte-for-byte keys. Stripe PI
beside settled POS tenders 409s to POS/card exit, single-PI
path and key unchanged. Leg semantics: admin amount is one
provider leg, sequential exits mirror POS. Tests fix12A 8 unit
plus 2 DB real services, fix11A lump mock replaced.
Slice B chat/kiosk key namespace: raw user/device keys reached
the globally unique journal key, planting deterministic keys
(food-order:<id>:oxsteed-credit) blocked victim orders/refunds
forever, chat retry phantom-replayed POP/quote/message, chat
refund replay validated nothing, tip and payment-request shared
a namespace, counter-kiosk shared guest order scope. Keys now
scoped hashed chat-op:pay/refund, chat-req:kind, kiosk-op:redeem,
screen-kiosk device wrap with reserved prefix, legacy rows
replay only when verifiably ours, planted legacy ignored,
bound chat retry returns original POP. Enabling fixes: kiosk
surface gates on food_pos, chat quote owner columns per kind.
Tests fix12B unit plus DB.
Slice C LOWs: capture replay beside cancelled/no-show job skips
bonus top-up creation, stamps and logs, replay still succeeds;
agent/kitchen/customer-cancel wallet and Credit refunds allocate
against tenders leg-scoped with unallocated fallback plus loud
log, never importing admin 409 into cancel; nonPosSettledCash
refunded share floors matching executor; generic POS refund
refuses beside unrefunded gift-card tender routing to gift-card
endpoint; queued approval and refund notification carry cash,
bonus share, and total breakdown. Second same-customer wallet
or second Credit POS tender capture refuses 409 before money
moves instead of recording a phantom tender. Tests fix12C 15
unit plus 5 DB.
Slice D real caps: seeded AML 500000 caps station and master,
customer 200000/50000 PIN-web, config DEFAULTS, seed values
parsed from migrations, volume cap exponent JPY/USD/KWD,
loyalty boundaries, provisional HTG ceiling, station vs
customer cap errors pinned. Tests fix12D 14.
D-2259 recorded.

Parked honestly: POS pos-credit:<raw> and similar paths can
still spell internal journal keys, follow-up namespace slice;
full multi-tender same-kind capture needs tender-scoped
references breaking food_order readers, guards fail closed;
gift-card auto-recredit policy and gift endpoint POS row;
station/master tier caps above seeded AML 500000 are dead
until config raises it, whether AML should cap master is
Emile's call; explicit volume cap minor applied flat across
currencies not exponent-scaled, flagged not pinned; tiny
partial 0bps, wallet reporting gross, comp policy stand.
Earlier parks stand.

## Fix round 13 (head 576491cd2 re-review)

Quality and long-term stability over speed. Money fails closed.
Gift double exit cap: the fix12 guard refused the generic POS
refund beside an unrefunded gift tender and passed once the
gift-card endpoint restored the card, but that endpoint writes
no POS refund row, so refund availability still counted the
gift leg and the generic refund could hand it back in cash a
second time. loadFoodOrderPayable now aggregates gift-ledger
refunds linked by originalLedgerId per gift tender (capped at
the tender, net of POS rows already allocated to it) and
computeFoodOrderPayable subtracts them from refund
availability; only the remaining cash leg exits generically.
Credit fallback leg scope: beside a mixed tender the allocated
refund fallback refunded the whole remainder through one
provider leg, stranding agent, kitchen, and customer cancels
on the Credit purchase or wallet debit cap when executor
pre-validation failed on tender metadata. The fallback now
receives this kind's leg balance (planned portions on executor
failure, zero with no provider call when the leg already
exited at the POS, whole amount only for the no-tender online
shape), all six call sites use the scoped amount, and a
fallback returning more than the leg fails closed. LOW
wording: parked list corrected below; the gift endpoint still
writes no POS row by design, the cap is the guard, and the
fallback is leg-scoped, not an unallocated whole-remainder leg.
Tests creditWiringFix13 7 unit plus 1 DB real SQL; fix12C unit
and DB, agentFoodRefundActions, foodOrderRefundAudit green.
D-2260 recorded.

Parked honestly: gift-card auto-recredit inside the generic
refund stays a policy call (operator still exits the gift leg
through the gift-card endpoint first); a legacy generic refund
row already recorded against a gift leg is indistinguishable
from a cash partial, so availability fails closed rather than
re-crediting; multi-tender same-kind capture and POS raw-key
namespace follow-ups stand. Earlier parks stand.

## Fix round 14 (head 95a431cbc re-review)

Quality and long-term stability over speed. Money fails closed.
Gift race ordering: the generic POS refund capped its amount
against payable loaded under the order lock, then ran the
wallet/Credit executors and the gift guard; a gift-card refund
committing in between (it locked only the card) made the guard
pass while the amount still counted the gift leg, so the leg
exited twice. The gift refund now locks order, then tender,
then card (the order every POS path already takes), and the
generic refund revalidates its amount after the guard locks
the tenders: a blank refund shrinks to the cash leg, an
explicit amount counting the restored leg refuses 409.
Fallback allocated recording: when executor pre-validation
refused planned portions (missing tender metadata), the
leg-scoped fallback recorded one unallocated row and
refunded_amount_cents stayed zero, so the POS cap could
re-credit the returned leg. The fallback now records allocated
FIFO across the planned portions, capped at the amount that
actually exited, with the lump provider identity stamped per
portion row; no-tender shapes keep the unallocated row.
Zero-leg align: a leg that already exited at the POS reports
legAlreadyExited; agent wallet no longer strands on it, kitchen
wallet/Credit stamp zero additional gross and report zero
moved now (never the order total), customer Credit aligns with
customer wallet (no refund claim, cash leg exits at the POS),
and zero-amount refund notifications no longer fire.
Tests creditWiringFix14 7 unit plus 2 DB real-SQL interleavings
(gift refund blocks behind the generic order lock, cash exits
once; fallback allocated, repeat zero leg, cash remains);
fix13, fix12C unit and DB, agentFoodRefundActions,
foodOrderRefundAudit, gift-card service/controller green
(80 targeted). D-2261 recorded.

Parked honestly: gift-card auto-recredit inside the generic
refund and the gift endpoint writing no POS row stand from
fix13; a pre-fix14 unallocated fallback row already recorded
under the bare key can replay-conflict against allocated
recording and fails closed for ops rather than double-counting
the tender cap. Earlier parks stand.
