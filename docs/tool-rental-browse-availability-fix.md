# Tool Rental public browse — calendar and sort repair

The existing booking lock in `server/controllers/toolBookingsController.js` rejects overlapping `pending`, `invoice_sent` and `payment_confirmed` bookings (inclusive date-only start and end), any earlier paid `payment_confirmed` rental ending before database `CURRENT_DATE` until returned, and scheduled maintenance in that period. An end date equal to today is not overdue, but still overlaps today's calendar. Publication and booking also have existing owner/payment/moderation/damage gates.

Before this repair, browse's date filter excluded overlapping bookings and maintenance but not overdue unreturned rentals outside the requested range; the booking endpoint would later reject the supposedly available tool. The “Available now” control lacked a backend calendar filter. “Most popular”/“Highest rated” were only sorted after pagination in the browser, so a more-reviewed or higher-rated listing beyond the loaded page could never rank first.

## Contract
- `GET /api/tool-rentals/browse?availableNow=true` (also `1`) adds the same existing status/inclusive calendar rules for database `CURRENT_DATE`, scheduled maintenance today and overdue paid/unreturned exclusion. Absent, empty, false or 0 keeps ordinary listing browse. Malformed nonempty values return a validation error. This is day-level calendar availability, not a guarantee of an immediate pickup appointment, time-of-day slot, or eventual booking.
- Existing valid `startDate` + `endDate` continues the same date validation and inclusive overlap/maintenance checks; it now also excludes earlier paid unreturned tools as the booking lock already does. With both filters, conditions are cumulative: free today and throughout requested dates.
- Calendar reads keep the existing lazy stale-pending expiration behavior, same DB date/status rules and notifications; no additional status or policy invented. Owner grants, active payment-method requirement, moderation, owner account, damage/missing items, public coordinate strip, and compare-id order are unchanged.
- `sort=most-popular` uses persisted `review_count`, the existing UI's meaning of popularity. `sort=highest-rated` uses persisted `avg_rating`. Both are maintained by `toolReviewsController` and migration `078b_tool_enhancements.sql`, sorted across the complete filtered set before paging, with exact `created_at DESC,id DESC` ties. Missing optional aggregate column on an old schema returns explicit unavailable status instead of a misleading newest-first result. Currency/price and other sort behavior unchanged.
- Browse is advisory; the booking endpoint remains authoritative under its existing per-tool lock. No booking, fee, payment, access, inventory or moderation policy changed. No schema migration.

## Verification
The focused synthetic route test `server/__tests__/toolRentalBrowseAvailability.test.js` exercises actual Express browse handler; its default suite checks SQL text and exact bound parameters, invalid input, retained visibility gates and ordering. Optional real PostgreSQL WASM fixture runs the actual query against a fresh in-memory PGlite database, never a network PostgreSQL URL or live data. It covers current-day endpoint equality, pending/invoice overlaps, stale pending expiry, overdue and returned statuses, today/end-date maintenance, combined filters, owner grants and payment/hold gates, hidden coordinates, and persisted sorting across page boundaries.

Local optional dependency installed offline in a disposable temporary directory (no repo dependency): `npm install --prefix /tmp/oxsteed-tool-rentals-sql-fixture --offline --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.5.8`.

From `server/`:
```sh
npx --no-install jest __tests__/toolRentalBrowseAvailability.test.js --runInBand --forceExit
# 9 passed, 2 optional tests skipped.
NODE_OPTIONS=--experimental-vm-modules TOOL_RENTAL_TEST_PGLITE_PATH=/tmp/oxsteed-tool-rentals-sql-fixture/node_modules/@electric-sql/pglite npx --no-install jest __tests__/toolRentalBrowseAvailability.test.js --runInBand --forceExit
# 11 passed, including real local SQL evaluation (all notifications mocked).
```

No production DB, booking, payment, account, send, deploy, or migration was used. The frontend wire is coordinated with the Services Tool Rental page work; this independent commit changes backend browse and tests only.

## Calendar endpoint follow-up
The existing calendar query selected PostgreSQL DATE columns as driver-created JavaScript Date objects, which serialized to timezone-dependent ISO timestamps (for example node-postgres parsed `2026-12-26` in Pacific/Auckland as `2026-12-25T11:00:00.000Z`). It also caught a failed maintenance read and returned an apparently empty schedule. Both facts conflict with the actual date-only booking rules.

The public `GET /api/tool-rentals/:toolId/availability` now formats DATE values directly in SQL as `YYYY-MM-DD`, for booked and maintenance dates. Existing `booked_dates` and `maintenance_dates` keys/statuses and all visibility predicates remain; the additive `overdue_unreturned` boolean comes from the same shared exact predicate as public detail and browse. Failed maintenance lookup reaches the normal error handler (not a fabricated success). The booking controller's actual mutation/locking logic is untouched.

The extended focused test verifies actual dates under non-ISO PostgreSQL DateStyle and Pacific/Auckland timezone, overdue true and release false, hidden tool denial, exact bindings, maintenance error propagation and a real SQL failed relation inside the disposable RAM database. No real database writes or notifications.

Final focused regression (same disposable PGlite path and VM flags above, plus 7 surrounding suites): 8/8 suites, 61/61 tests passed, including actual date-only PostgreSQL query and expected failure on a temporarily renamed in-memory maintenance relation.
