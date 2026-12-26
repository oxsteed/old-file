# Merchant support scope regression

Baseline: 7a43279d3d19a771c56554412fba6c454f0cb549.

The real RestaurantMerchantSupport component had independent asynchronous queue and detail reads without request-generation or tenant guards. A delayed tenant A queue response overwrote tenant B after a restaurant switch. The synthetic browser regression on the unchanged baseline failed with “Late A list must not render under B” (expected 0, actual 1). A failed or superseded detail read could also leave old case data and eligible actions mounted. The reply draft was cleared before a response succeeded, and retry generated a new idempotency key.

The frontend now binds each queue/detail read and action to the active authenticated session, selected authorized restaurant, case and request generation. It rejects mismatched case/restaurant responses, explicitly distinguishes loading/failed/empty states, prevents concurrent duplicate writes, retains failed reply drafts and their retry key, and uses the actual currency code for a validated integer minor-unit offer. Switching restaurants from a case returns to the destination's queue. No server routes, permission policies, financial calculations, global navigation or footer were changed.

Verification: isolated loopback synthetic browser fixture (not production) reproduces delayed A/B queue and case reads, failure and retry, exact scoped reply body/idempotency key, and explicit inaccessible restaurant. The existing support media dialog browser fixture remains intact and passes. Both browser checks passed (2/2); the async honest state static suite passed (22/22). No live merchant data or writes were used.
