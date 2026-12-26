# Restaurant inventory remainder (2026-12-19)

Long-term system: one lot ledger. This checkpoint closes the multi-store
leg of the inventory mockup and the capped-list truth gaps left after the
urgent ledger/receiving slice (#1067) and inventory depth (#1099). Store
transfers, the HQ rollup, and every count/expiry/replenishment list read
and write the existing `restaurant_inventory_items` / `_lots` /
`_adjustments` ledger; no parallel stock quantity exists anywhere.

What shipped, default ON:

- Inter-store transfers. An operator names an explicit destination item
  at a different store (same unit); FEFO usable lots move preserving lot
  number and expiry, the untracked remainder stays untracked (no invented
  lot), both items' on-hand move in one transaction, and
  `transfer_out` / `transfer_in` ledger adjustments record both legs.
  Expired, quarantined, and reserved stock never transfers; quantity is
  bounded by available stock and fails closed. Assigned-store scope must
  cover both stores. A store transfer is born completed because the
  stock already moved atomically; pending/cancelled store transfers are
  refused.
- Area transfers keep their shape but can no longer claim more than
  available stock, and status is forward-only (pending to completed or
  cancelled; terminal rows immutable).
- HQ store rollup: per-store usable / reserved / expired / quarantined /
  low counts, scoped to the caller's stores. Stock value sums only when
  every priced item at the store shares one currency; mixed currencies
  list the codes with a null value. No FX rate is ever invented.
- Capped-list truth: count-due, expiry watchlist, replenishment, transfer
  history, and the rollup return `truncated` when capped, and the expiry
  summary aggregates over all lots instead of the capped page. The depth
  tab shows a showing-first-N note and gains a Transfers and stores
  section (rollup, transfer form, history) in five locales.

Deletes: caller-asserted transfer quantities above available stock,
any-to-any transfer status flips, capped summaries presented as totals,
and the missing-transfer-UI dead end. Nothing else was removed; the
ad-hoc count, count program, recall, and replenishment paths are
unchanged.

Gate: `restaurantInventoryStoreTransfer.db.test.js` (real PostgreSQL,
temp tables, wired into CI beside the urgent-ledger regression) covers
FEFO lot movement with expiry preservation, both ledger legs, replay
safety, expired/quarantined/reserved refusal, same-store/unit/scope
fail-closed, rollup scoping and mixed-currency honesty, area bounds, and
terminal immutability. Full server suite, client `build:ci`, growth
instrumentation, and five-locale i18n gates run before push.

Flippable decisions (defaults shipped ON, D-2352 to D-2355 in
persona-roadmap-decisions.md): explicit destination item with no twin
auto-matching; atomic completed store transfers with no in-transit state;
mixed-currency rollup value null instead of FX conversion; capped lists
flag truncation instead of silently presenting partial totals.

Parked, unchanged: POS partial-refund restore, duplicate-invoice
pre-deploy scan (deploy domain), active-twin duplicate decision,
in-transit transfer state with receiving confirmation, recipe
theoretical-vs-actual depth.

## Remainder next (2026-12-22, D-2700 to D-2707)

Long-term system: one lot ledger, one reservation/restore ledger. This
checkpoint closes the three parked legs named above: POS partial-refund
restore, in-transit transfer state with receiving confirmation, and
recipe theoretical-vs-actual depth. Duplicate-invoice pre-deploy scan
stays deploy domain; active-twin duplicate decision stays parked.

What shipped, default ON:

- POS partial-refund restock. A refund carries explicit dish units
  physically returned (`restockItems`); money amount never infers stock.
  Only that ingredient share restores, cumulative-rounded per reservation
  and lot consumption, in the same transaction as generic, wallet,
  OxSteed-credit, and gift-card refund legs. Processor card refunds
  promise the lines on the pending row, execute only when settled, and
  surface a restock error without rewriting settled money. Replay, a
  second partial, and a later full cancel-restore restore only the
  remainder. A never-consumed line fails closed before money moves.
- In-transit store transfers. Dispatch deducts the source and stages the
  FEFO lot share at the destination in `in_transit` lots that are on
  hand nowhere and excluded from lot totals. Only the destination store
  confirms receiving, partial receipts credit what arrived, and a
  manager closes short with a reason as discrepancy: staged lots for the
  missing share write off and the loss ledgers as
  `transfer_discrepancy`. Rollup and admin summary report in-transit
  quantity, count, 48-hour overdue, discrepancy, and restocked units.
- Recipe theoretical-vs-actual. Theoretical mirrors consumption:
  auto-managed menu and modifier mappings, conversion and yield, paid
  and partially-refunded orders, restocked dish units subtracted, net
  sales after settled POS refunds. Actual is ledger parts: net usage,
  waste, write-offs, count shrinkage. Variance percent flags past the
  restaurant threshold (default 10%); unknown unit cost is null, never
  zero; mixed currencies stay excluded; rows cap with truncated truth.
- Surfaces in five locales: merchant refund modal restock quantities,
  depth dispatch/receiving and recipe sections, rollup in-transit line,
  admin analytics counts.

Deletes: POS refunds restoring nothing, amount-proportional stock
guesses, destination stock before arrival, status-flip completion of
in-transit transfers, source self-confirmation, silent shortfalls,
modifier-blind theoretical, gross-usage actual, zero-cost invention.

Gate: `restaurantInventoryRemainderNext.db.test.js` (real PostgreSQL,
temp tables, wired into CI beside the store-transfer regression) covers
partial restock slices with lot share, replay and conflict, exceed and
never-consumed refusal, full-restore remainder, in-transit staging and
usable-nowhere rollup, destination-scope receiving, partial receipt lot
activation, discrepancy close, and recipe variance with modifiers,
restocked units, actual parts, and refund net sales. Full server suite,
client `build:ci`, growth instrumentation, and five-locale i18n gates
run before push.
