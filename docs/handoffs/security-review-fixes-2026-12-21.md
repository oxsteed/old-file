# Security review fixes handoff (2026-12-21, supersede)

**Supersedes:** PR #1211 (head `e52366f67`, base `old-files-claude`,
do-not-merge: CI red from its own changes plus deploy blockers).
This branch cherry-picks #1211's five commits onto `backup`
(`69a4d79ad`) and fixes the blockers; PR targets **`backup`**.

**Review:** 2026-12-21 deep security review (22 findings), plus L-9
from the coverage-gap review (A/B test assignment/event ownership).

**Decisions:** D-2417..D-2434. #1211's D-2389..D-2404 collided with
portal/runner/equipment/brand decisions already on `backup`, and
D-2413..D-2416 belong to PR #1210, so the review decisions were
renumbered +28.

| ID | Status | What changed | Decision |
|---|---|---|---|
| H-1 | fixed | `chatNamespace.js` uses `assertConversationParticipant` | D-2417 |
| M-1 | fixed | `resetPassword` keeps TOTP/backup codes; passkeys still revoked; stale TOTP-clear test updated | D-2418 |
| M-2 | fixed | Pinned HTTPS POST, total deadline, 64KB response / 1MB request caps, Host/framing header strip, IP deny normalization (mapped/translated/NAT64/Teredo/6to4), pinned-IP rotation re-pins and delivers, response_body redaction | D-2419 |
| M-3 | fixed | Scan + required sniff on access attachments, lender proofs, dispute evidence; scanner failure is 503, never a file verdict | D-2420 |
| M-4 | fixed | `isSignupPasswordValid` on reset/change | D-2421 |
| M-5 | fixed | Checklist party-scoped; `getShipment` fails closed without a user | D-2422 |
| M-6 | fixed | Publish/unpublish/sync-stock/delete bind `:businessId`; delete checks the scoped result before unpublishing | D-2423 |
| M-7 | fixed | Consolidation transitions `AND brand_id`; DB tests pass brandId, cross-brand refusal covered | D-2424 |
| L-1 | fixed | `client/package.json` vite 8.4.5 | — |
| L-2 | fixed | semver override scoped to `semver@^7.0.0` in server; dropped in client (no 7.x consumer, babel keeps patched 6.3.2) | — |
| L-3 | fixed | Production scanner required; `FILE_SCAN_ALLOW_SKIP` wins over the Compose REQUIRE default | D-2425 |
| L-4 | fixed | Removed `ws:`/`wss:` CSP wildcards; Giphy origins added explicitly | D-2426 |
| L-5 | fixed | Atomic, lock-aware OTP bumps and issue/resend claims on every OTP path; attempts survive resend/restart | D-2427 |
| L-6 | fixed | `parseCents` integer-only | D-2428 |
| L-7 | fixed | `USER node` plus entrypoint volume-ownership migration then privilege drop | D-2429 |
| L-8 | fixed | DB TLS verified by default, no silent plaintext, CA inline/file, Compose plumbing | D-2430 |
| I-1 | documented | D-2107 fail-open unchanged; deploy CF-IPCountry | D-2431 |
| I-2 | documented | Redis required for fleet-wide rate limits | — |
| I-3 | documented | Restaurant display namespace acceptable (no code) | — |
| I-4 | documented | Support webhook dedupe; timestamp hardening deferred | — |
| I-5 | documented | AWS Location browser key already restricted (verified Dec 21) | — |
| I-6 | fixed | Giphy key via build arg through Dockerfile/Compose; CSP allows api/media giphy; catalog fallback without key | D-2432 |
| L-9 | fixed | A/B assignment/event require the test to belong to the caller; URL ids authoritative; events count once | D-2433 |
| — | fixed | `SECURITY.md` published (private reporting + support@oxsteed.com) | D-2434 |

## Long-term system, deletions, gate

- System: one admission rule for HTTP and socket message access; one
  pinned, capped, deadline-bound outbound webhook sender; one
  lock-aware OTP claim/bump shape on every code path; one scoped-IDOR
  rule (URL scope checked in the write itself); fail-closed production
  defaults with named opt-outs (scanner, DB TLS, container user).
- Deletions: global `ws:`/`wss:` CSP wildcards; beta Giphy key;
  unscoped semver override; fetch-based webhook delivery; TOTP
  clearing on email reset; attempts-reset on OTP resend/restart;
  pinned-IP mismatch hard block; dead AbortController in redelivery.
- Gate: targeted suites in the PR body plus coordinator full gate
  before merge.

## Deployment actions (Emile, console only, not code)

1. **DB TLS (D-2430):** production `DATABASE_URL` with
   `sslmode=disable` now refuses to boot. Either give the DB a TLS
   listener and set `sslmode=verify-full` plus `DATABASE_SSL_CA`
   (inline PEM) or `PGSSLROOTCERT`, or explicitly set
   `DATABASE_SSL_ALLOW_PLAINTEXT=true` for the private-network DB.
   `DATABASE_SSL_INSECURE_SKIP_VERIFY=true` remains the named opt-out
   for unverifiable chains (cannot downgrade verify-ca/verify-full).
2. **Scanner (D-2425):** ClamAV is already in Compose
   (`CLAMAV_HOST=clamav`); `FILE_SCAN_ALLOW_SKIP=true` is the only
   opt-out and now actually wins over the REQUIRE default.
3. **Container (D-2429):** no manual volume chown needed; the
   entrypoint migrates ownership and drops to `node`. Coolify must
   keep the Compose `user: "0:0"` on the app service for that
   migration to run; the app process itself never runs as root.
4. **Giphy (D-2432):** optionally set `VITE_GIPHY_API_KEY` in Coolify
   build variables; without it the picker uses the local catalog.
5. **security.txt:** Cloudflare-managed; point its Policy URL at the
   published `SECURITY.md` (GitHub security policy page) in the
   Cloudflare console. No code change can do this.
6. **I-1/I-2:** confirm `CF-IPCountry` and `REDIS_URL` on replicas.
