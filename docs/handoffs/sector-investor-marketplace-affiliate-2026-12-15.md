# Sector batch handoff: Investor, Marketplace, Affiliate (2026-12-15)

Quality and long-term stability over speed. Base backup 2a55006ed.
Decisions D-2202 to D-2210. Migration 20261215144500_marketplace_affiliate_sector.sql.

| Finding | Status | Notes |
|---|---|---|
| INV-01 | fixed docs only | Invest docs match D-752 default ON, nothing turned off |
| INV-02 | fixed | Deadline refusal 409, replay preserved, D-2202 |
| INV-03 | fixed | Unpublished docs reviewer/rep only incl reporting library, D-2203 |
| INV-04 | fixed | Existing-account invite finish, proof preserved across sign-in |
| INV-05 | fixed | Admin investor invitation form in Access Control |
| INV-06 | fixed | Logo, labels, five-locale invite page and branded localized emails |
| INV-07 | fixed | Structured answers, client-localized, exponent money, D-2204 |
| INV-08 | fixed | Q&A ids owner/reviewer/rep only |
| INV-09 | fixed | storageRef/uploadedBy reviewer/rep only |
| MK-01/AFF-02 | fixed | product_image_url AS image_url everywhere, regression tests |
| MK-02 | fixed | Atomic reserve, commit on paid, release, 120 min expiry job, D-2205 |
| MK-03 | fixed | Confirm pending-only, PI cancelled on cancel, D-2207 |
| MK-04 | fixed, 2 parks | Shipping address or pickup, window, code, D-2206. Parked: dedicated pickup-ready notification type, supplier pickup-code verification endpoint |
| MK-05 | fixed | Checkout copy clarified, five locales |
| MK-06 | fixed | Localized categories, locale/currency money, RTL logical alignment |
| MK-07 | fixed | Localized status and dates, no seconds |
| MK-08 | fixed | Whole-number quantity 1..999 |
| MK-09 | fixed | Shared branded email layout, five locales, exponent money |
| AFF-01 | interim + foundations, remainder parked | Server-side referrer attribution, buyer not partner, legacy rebate labeled not payable, explained codes and appeal path, D-2208. Parked: true supplier identity separate from attribution (own-cart no-referrer orders may miss supplier inbox), broader product-link journey, legacy rows in already-created payouts, statement/export legacy labeling, commission-specific appeal flow |
| AFF-03 | fixed | Idempotent click tracking, referrer recorded, no URL join |
| AFF-04 | fixed | Explained payout errors with fraud-screen counts |
| AFF-05 | fixed | App-language dates, logical alignment |
| AFF-06 | fixed | Supplier responses drop buyer email/id, D-2209 |
| AFF-07 | fixed | Self and same-device referral refused, D-2210 |

Tests added: sectorInvestor20261215.db.test.js, sectorMarketplaceAffiliate.test.js,
sectorMarketplaceAffiliate.db.test.js, plus updated invest, checkout, payout and
email suites. Gates: client build:ci, growth instrumentation write+check,
verify:i18n, migration-history, full server suite (see PR).

Known pre-existing failure: gapsPropertyPanels.db.test.js test 323 on backup (F-A10 parked).

## Open decisions
1. Supplier identity model separate from affiliate attribution (AFF-01 park).
2. Pickup-ready notification type and supplier pickup-code verification (MK-04 parks).
3. 120 minute pending-order hold is flippable (D-2205); legacy checkout callers without fulfillmentMethod fail closed (D-2206).
4. Legacy commissions inside already-created payouts: recheck or leave (money, fails closed until decided).

## Review fix round (second pass, from 659a589ae)

Quality and long-term stability over speed. Decisions D-2211 to
D-2214 added; D-2207 wording corrected to match the code.

| # | Finding | Status | Where |
|---|---|---|---|
| HIGH 1 | Paid order cancelled with no refund, stock resold | fixed | reconcileOrderPaymentBeforeCancel in marketplaceStock.js; buyer cancel refunds through paid path, admin cancel 409 order_already_paid, expiry leaves paid; unverifiable payment refuses/skips, local row never marked canceled on Stripe refusal. Regression tests: succeeded intent + pending + cancel, + expiry |
| MED 2 | Refunded paid orders never restock | fixed | Full-refund settlement restocks same transaction, 'restocked' anchor (migration 20261215204500); partial refunds do not restock, D-2211 flippable |
| MED 3 | Mirror sync reopened held/sold units | fixed | publish + syncStock subtract net committed, floor at reserved, D-2213 |
| MED 4 | Explicit referral link ignored program type | fixed | All sources type-matched per line, priority explicit, cart, signup, D-2212 |
| MED 5 | Signup attribution never expired | fixed | 90 day window, D-2212 flippable |
| LOW 6 | Reserve retry double-counted reserved_quantity | fixed | Insert idempotency row first; only inserter moves counter |
| LOW 7 | Second-pass low | parked | Deferred to a follow-up batch: not money, stock, or attribution correctness; fixing it inside this round would widen the diff beyond the verified findings. Needs the finding text carried into the next batch brief so it is not lost |
| LOW 8 | Second-pass low | parked | Same as LOW 7: parked explicitly, not silently dropped; carry into next batch with its file/line |
| LOW 9 | Expiry batch throughput | fixed | Drains batches of 50 up to 20 batches per run, fence asserted per batch and per order, skipped-only batch stops the loop |
| LOW 10 | D-2207 wording vs code | fixed | Decision record corrected; D-2214 records the reconcile rule |

Open decisions after fix round: D-2211 partial-refund restock
policy, D-2212 90 day signup window, plus the parks above and the
original open decisions list.
