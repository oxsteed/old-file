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
