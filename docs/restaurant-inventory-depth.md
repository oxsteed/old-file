# Restaurant inventory depth (2026-12-18)

Long-term system: one lot ledger. Count program, expiry/recall, and
replenishment intelligence all read and write the existing
`restaurant_inventory_items` / `_lots` / `_adjustments` ledger; no parallel
stock quantity exists anywhere. Count posting and recall write-off land as
ledger adjustments (`count` / `write_off`, `source_type` = `count_session` /
`recall`); replenishment drafts land as ordinary pending purchase requests
with their explainable basis stored on the request. Nothing auto-orders,
auto-approves, or auto-writes-off.

Deletes: nothing. The urgent ledger/receiving slice is the foundation; this
build adds sessions, recall cases, and suggestions on top of it. The ad-hoc
single-item count stays as the quick correction path; the count program is
the scheduled, blind, variance-approved path.

Gate: `restaurantInventoryDepth.db.test.js` (real PostgreSQL, temp tables)
covers blind-count variance approval, posting that preserves intervening
movements, recall quarantine + lot-to-order trace + disposition gating,
expiry bulk write-off, and explainable replenishment drafts that never
stack on an open request. Full server suite, client `build:ci`, growth
instrumentation, and five-locale i18n gates run before push.

Flippable decisions (defaults shipped ON):
- D1 Count variance tolerance 5% per session; any line beyond it needs a
  manager approval before posting. Within tolerance, submit posts directly.
- D2 Blind counts default on: counters without `inventory.manage` never see
  expected quantities until the session is submitted.
- D3 Posting applies the variance delta (counted minus expected snapshot)
  to current on-hand, so receipts/usage during the count are preserved;
  a post that would breach reservations or expired/quarantined holdback
  fails closed for the whole session.
- D4 Expired stock is never auto-written-off; a manager dispositions it
  from the expiry watchlist. Expired lots can never be released.
- D5 A recall quarantines every matching lot immediately (fail closed: no
  matching lot, no recall case), traces lot consumptions to orders, and
  cannot close until every held lot is released or written off.
- D6 Replenishment basis: 28-day usage window from the ledger, lead time
  per item (default 3 days), 2 safety days, 7 review days. Suggestions are
  explainable and draft-only; approval stays with a human.
- D7 Count cadence per item (`count_interval_days`, default 30 for the due
  list); overdue items surface first.
