# Security review fixes handoff (2026-12-21)

**Base branch (Emile change):** `old-files-claude` at `2c4f6ecb6` (PR #1208). PR targets **`old-files-claude`** (not `backup`).

**Review:** `uploads/2026-12-21-security-review.md` (22 findings).

**Fix branch:** `cursor/security-review-fixes-2026-12-21-7eee`

| ID | Status | What changed | Decision |
|---|---|---|---|
| H-1 | fixed | `chatNamespace.js` uses `assertConversationParticipant`; test mock updated | D-2389 |
| M-1 | fixed | `resetPassword` keeps TOTP/backup codes; passkeys still revoked | D-2390 |
| M-2 | fixed | Pinned HTTPS POST, NAT64/6to4 deny, pinned_ip mismatch block, response_body redaction | D-2391 |
| M-3 | fixed | Scan+sniff on access attachments, lender proofs, dispute evidence | D-2392 |
| M-4 | fixed | `isSignupPasswordValid` on reset/change | D-2393 |
| M-5 | fixed | `logisticsComplianceController` uses `shipmentService.getShipment` | D-2394 |
| M-6 | fixed | publish/unpublish/sync-stock scope by `:businessId` | D-2395 |
| M-7 | fixed | Consolidation transitions `AND brand_id` | D-2396 |
| L-1 | fixed | `client/package.json` vite 8.4.5 | — |
| L-2 | fixed | `semver` **7.8.6** overrides server+client (`npm audit` clean) | — |
| L-3 | fixed | Production default `malwareScanRequired`; `FILE_SCAN_ALLOW_SKIP` opt-out | D-2397 |
| L-4 | fixed | Removed `ws:`/`wss:` from CSP connect-src | D-2398 |
| L-5 | fixed | Atomic OTP attempt increment | D-2399 |
| L-6 | fixed | `parseCents` integer-only | D-2400 |
| L-7 | fixed | Dockerfile `USER node` | D-2401 |
| L-8 | fixed | `databaseConfig.js` + verifier scripts use shared TLS helper | D-2402 |
| I-1 | documented | D-2107 fail-open unchanged; deploy CF-IPCountry | D-2403 |
| I-2 | documented | Rate limiter Redis comment + PR deployment note | — |
| I-3 | documented | Restaurant display namespace acceptable (no code) | — |
| I-4 | documented | Support webhook dedupe by event_id; timestamp hardening deferred | — |
| I-5 | documented | Restrict `VITE_AWS_LOCATION_API_KEY` in AWS console (PR) | — |
| I-6 | fixed | Giphy search only when `VITE_GIPHY_API_KEY` set; else local catalog (D-1477) | D-2404 |

## Deployment actions (Emile)

1. **L-3 / L-7:** Ensure ClamAV reachable (`CLAMAV_HOST`) in production or set `FILE_SCAN_ALLOW_SKIP=true` only with acceptance of risk. Ensure upload volumes writable by uid `1000` (`node`).
2. **L-8:** Install provider CA or set `PGSSLROOTCERT`; use `DATABASE_SSL_INSECURE_SKIP_VERIFY=true` only for legacy DB endpoints until CA is wired.
3. **I-1:** Confirm Cloudflare sends `CF-IPCountry` on production traffic.
4. **I-2:** Confirm `REDIS_URL` on all app replicas.
5. **I-5:** AWS Location API key HTTP referrer/origin restrictions.
6. **I-6:** Optionally set `VITE_GIPHY_API_KEY` at build time.

## Gates

1. `cd client && npm run build:ci`
2. Growth instrumentation write/check if needed
3. `npm run verify:i18n` (server)
4. migration-history
5. Server Jest suites with `NODE_OPTIONS=--max-old-space-size=4096 --maxWorkers=2`

## Workers Builds: oxsteed-status (item 3)

- **c6566200e:** Cloudflare check failed; PR diff does not touch `status-worker/` (only `Dockerfile` + lockfiles among infra).
- **Base `2c4f6ecb6`:** same Worker check **succeeded** (15:01 UTC).
- **Local:** `status-worker/npm test` and `npx wrangler deploy --dry-run` pass.
- **Likely:** transient Cloudflare Workers Builds flake or dashboard build config reacting to repo-wide lockfile churn; re-run expected on next push.

## Tests added

`server/__tests__/securityReview20261221.test.js`; updates to `ws3-input-validation.test.js`, `chatNamespaceConversationJoin.test.js`.