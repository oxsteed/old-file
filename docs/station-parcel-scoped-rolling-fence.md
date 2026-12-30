# Station / parcel config-integrity scoped rolling fence (guard-only)

This is a predeployment bridge, not #1630 itself. No SQL, price, custody rule, wallet movement, launch flag, provider, schema or default fee change. It adds temporary admission control for five operations; the rest of the application and traffic readiness remain unchanged. No actual deployment.

## Exact source census (protected base 6670000)

Stable edge scripts/two-host-origin-proxy.cjs uses net.createServer, picks the target per TCP connection, pipes raw bytes. It cannot safely filter HTTP paths (keepalive, case/trailing aliases, direct origins). Cloudflare-only filtering is insufficient.

Five actual methods:
- POST /api/credit-cashback/stations/sessions/confirm → creditStationsService.confirmSession
- PUT /api/credit-cashback/admin/config → creditCashbackService.setConfig
- POST /api/parcels/quote → oxsteedLogisticsService.quote
- POST /api/parcels/shipments → oxsteedLogisticsService.createShipment
- PUT /api/parcels/admin/config → oxsteedLogisticsService.setConfig

All calls reach the actual exported async service entry regardless of URL casing, trailing slash, direct origin, proxy or other callers of the same export. No current alternate runtime mount or background call reaches these five methods. Both config writes have one actual service UPSERT. Legacy /api/logistics/shipments and admin create use different shipmentService and remain unaffected. warehouseIntegrations/parcelRates is pure/staged, not a mounted parcel quote caller.

Existing parcel tracking, custody, consent, intake, pickup, delivery, return/cancel, claims, escrow resolution, prepaid funding, storage fees, and Station reversal/cancel/complaints/history remain available. This is not a blanket cash-out pause. Preview remains available but no confirmation can pass while closed.

The old and new cashback getConfig are also used by broader credit/food/job/retail services, claim-code paths, and scheduled credit-bonus and volume-bonus worker; #1630 intentionally fails closed on malformed/unavailable config globally. Preflight must verify actual complete seeded controls and strict validation across both services; never claim every legacy operation is unaffected under corrupt settings. No old worker after handoff. No manual/process/SQL config writes during fence.

## Guard-only rollout, no broad downtime

1. Before guard-only release verify the exact existing RO /app/server/runtime/release-metadata volume on both hosts (cloud web+worker share cloud volume; Mac web own). App cannot write/replace control. Root provisions exact file station-parcel-release-fence.json mode 0644 or tighter readable, directory uid0 without group/world write. No symlink, path override, writable mount. Initial canonical bytes: {"generation":"<64 lowercase hex>","state":"open","version":1} followed by newline. Use atomic fsync-backed replace by separately reviewed authorized operator tooling; no in-place edits, no app writer, preserve unrelated metadata. No automatic expiry/open.
2. Roll this guard-only exact source with explicit open control provisioned. Old binary ignores file; guarded new binary passes valid open operations through unchanged; auth, role and transactions unchanged. Verify both origins/sole admitted worker healthy, no unguarded origin or old keepalive/upstream remains. Independently check direct-origin and alternative worker paths. If RO control cannot be proven, don't roll.
3. For #1630, hold original controller exclusive mutex. Atomically close same new generation on both hosts, public site stays up. Query direct loopback GET /internal/release/station-parcel-fence inside each exact cloud web, cloud combined worker, and Mac web. Require closed expected generation, exact process/container identity, activeTotal and all five counters zero. Missing/invalid status or replacement process is not drained. TCP connections may persist; new affected calls on any connection recheck service fence. Unrelated calls continue. Client disconnect may leave admitted Promise running, so wait actual Promise to settle/transaction complete; do not force abort or infer zero from HTTP response/finish.
4. Verify actual app role supports #1630 new table SHARE and existing writes, complete seeded config and explicit master/lane decisions. Verify no unapproved external writer/role, pending config change or stale in-flight request. Verify actual DB transition safety, old/new immutable image, fresh encrypted backup/rollback. Guard-only rollback compatible, no schema delta and guard closed. No product price/cap edits.
5. Reconcile #1630 onto guard-only protected default retaining wrappers and protected CI, then roll while generation closed. Both old/new guarded binaries deny affected calls, nonaffected traffic continues, /ready unchanged. If process dies verify old transaction/role drain and exact replacement identity. Any uncertainty keeps affected scope closed, site otherwise online; no automatic reopen.
6. Verify exact new origins and sole worker running, no superseded writer path or old operation, same generation/zero counts, healthy site/postbackup. Only then separately authorized root atomically opens same generation both hosts and verifies intended routes using synthetic/nonmutating acceptance, no real funds or parcels.

Loopback diagnostic checks actual socket remote/local addresses, not proxy headers, rejects forwarded metadata, no-store, does not contribute to readiness. Do not expose via public container mapping. App has no close/open authority. Guard enforced production/unspecified/unknown runtime mode; normal local test/development explicitly separate, not valid production releases.

## Proof boundary

Synthetic Node test covers exact control encoding, all five operation denials, admitted completion/rejection, direct-only diagnostics, real local HTTP disconnection, late admission/unrelated endpoints healthy, and exact mounted service source census. HTTP fixture synthetic, not deployed Express or real money/custody. Hosted CI and actual root-owner RO mount/preflight remain mandatory. No schema changes, provider calls, activation, or live mutation.
