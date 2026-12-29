# Dock & Yard Phase 2: read-only floor visibility

This source-only increment extends the merged Phase 1 scheduling package. It does not mount the production room or router, grant access, change the schema, trigger a notification or perform any warehouse, order, receiving, shipment or financial operation.

## Floor-board contract

An authenticated operator first selects an existing warehouse and client custody assignment. The operator-only Floor display button switches the existing room to large, high-contrast, read-only signage without loading carrier controls, the setup editor or displaying business/client names. The physical warehouse code, local time zone, last database observation time, door codes, load codes and reserved windows remain visible.

The staged endpoint `POST /api/logistics/dock-scheduling/operator/:grantId/floor` accepts exactly `{}`. It checks the same country, non-impersonation and Logistics capability as Phase 1, plus the current explicit operator grant and WMS assignment. A single repeatable-read, read-only transaction uses the existing restricted SQL routines to resolve the selected grant and date in the warehouse's IANA zone. No additional database grants are required. `Cache-Control: private, no-store` applies. The response is an allowlisted projection with **no appointment IDs, client/carrier identity, invitations, event tokens, configuration, or other custody's bookings**. There is no carrier endpoint.

The states are strictly intervals from the server's clock:

- Upcoming: observation is before the scheduled start.
- Reserved time now: observation is inside the half-open reservation interval.
- Scheduled window ended: observation is at or after the scheduled end.

An empty door column **does not mean available**; other assignments and physical yard activity are not shown. Neither a current booking nor an elapsed window is evidence of truck arrival, completion, no-show or detention. The display labels and metrics notice make this distinction explicit. The screen polls every 30 seconds after the previous request settles and allows manual refresh. While refreshing, the previously timestamped snapshot may remain briefly visible with a busy indicator. Authorization failure, server failure or malformed response clears it; selecting a different grant or changing viewer removes any prior scope.

## Deferred Phase 2 and Phase 3 acceptance

Arrival, on-time and actual dwell metrics require a trustworthy append-only operational-event stream with actor, actual event time, appointment/version identity and authorized transitions. That stream must coordinate with cancellation/rescheduling and independently verify physical door/yard assignment. Driver/kiosk check-in, gate events, at-door/in-progress/completion states and departure evidence belong to the next operational slice, not deductions from booking times.

Email/SMS delivery and live push should consume committed, scoped operational events through existing provider/outbox infrastructure with consent, idempotency, retry, and delivery status; real messages are outside this work. Do not send a booking confirmation or calculate detention/payments from a screen refresh. Before any production use, verify authorization, operational reporting semantics, tenant-specific display exposure and launch gates separately. This slice leaves WMS inventory and billing untouched.

## Local acceptance

Run the existing isolated native and browser fixture through the real staged HTTP routes (never attach a supplied database):

```sh
scripts/test-wms-foundation.sh --dock
DOCK_TEST_BROWSER=1 scripts/test-wms-foundation.sh --dock
NODE_ENV=test node --test --test-concurrency=1 client/scripts/dockSchedulingView.test.cjs
```

The suite checks interval boundaries, warehouse-local date, scoped redaction, no-store, wrong grant/country/role/impersonation and revoked grant denial, unchanged WMS movement/outbox/charge tables, translated screen labels in five catalogs, the 320px dark Arabic RTL and desktop layout, error/retry, manual/automatic refresh, leaving display mode, and the prior Phase 1 scheduling/concurrency regressions. Protected full-client/CI acceptance remains required.
