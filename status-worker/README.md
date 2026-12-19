# OxSteed independent status Worker

Long-term system: Cloudflare Worker at `status.oxsteed.com`, independent of
the app origin, app database, and `oxsteed-v2` tunnel. Deletes tunnel
dependence, the plain Ox text tile, and the "all systems" overclaim.
Real OxSteed logo always (`public/logo.png`, copied from
`server/assets/brand/oxsteed-logo.png`).

Zero runtime dependencies. D1 is the system of record, KV the published
snapshot, R2 postmortems. Cron probes every minute from Cloudflare edge.
Stale over 3 minutes means banner plus Unknown, badge included. Unknown is
never green. Subscriber email is AES-GCM encrypted with HMAC blind index.

## Test

```sh
cd status-worker && npm test
```

Gate: tunnel-stopped drill test proves the Worker still serves honest
status when the origin is down; stale test proves Unknown, never green.

## Deploy and cutover (Emile domain, DNS and Cloudflare account)

1. `wrangler d1 create oxsteed-status`, `wrangler kv namespace create STATUS_KV`,
   `wrangler r2 bucket create oxsteed-status-postmortems`. Paste IDs into
   `wrangler.toml`.
2. `wrangler d1 execute oxsteed-status --file=schema.sql`
3. Secrets: `wrangler secret put STATUS_PII_KEY`, `STATUS_HEARTBEAT_SECRET`,
   `RESEND_API_KEY`. Fill `STATUS_ADMIN_OWNERS` with Access emails.
4. Cloudflare Access application covering `status.oxsteed.com/admin*` and
   `/api/admin/*`, passkey or TOTP second factor. Break-glass recovery held
   by Emile, tested before cutover.
5. `wrangler deploy` to workers.dev preview. Run probes against production
   for at least 7 days, building real history. No invented uptime.
6. Attach `status.oxsteed.com` as Worker custom domain. This replaces the
   Tunnel DNS record for status only. Root and www untouched. Zone SSL mode
   unchanged in this work.
7. Remove the status published-application route from `oxsteed-v2`.
8. Verify page, API, badge, subscribe, admin, light, dark, mobile, RTL,
   forced stale banner. Then redirect `oxsteed.com/status` here and update
   footer and help links.
9. Incident drill with a test component before announcing.

## Rollback

Re-add the status route to `oxsteed-v2` and restore the Tunnel DNS record
for `status.oxsteed.com`. Record exact record values at cutover time, not
from memory. Old in-app page stays deployable until cutover soaks 14 days.

## Cost

Expected $0 to $5 per month excluding SMS. SMS notifications are phase 2.
Set a Cloudflare billing alert. Watch the watcher with one external ping
independent of Cloudflare, alerting Emile if status itself goes dark.

## Probe and admin configuration

- Admin fails closed until `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set;
  the Worker validates the Cloudflare Access JWT signature and audience.
  Header-only identity is never trusted in production. workers.dev is off.
- HTTP probes with defaults: web, API, support, plus the app's safe
  read-only probe signals at `/api/health/probes/{payments,credit,verify,
  search-maps,database}` (status-only payloads; unconfigured subsystems
  report Unknown, never green). `PROBE_*_URL` env overrides any default.
- Heartbeat components (email-sms, uploads, jobs, logistics): the app
  sends automatically from the worker-owner replica when
  `STATUS_HEARTBEAT_SECRET` and `STATUS_URL` are set in the app env
  (server/services/statusHeartbeat.js); only configured subsystems beat.
  `node status-worker/scripts/heartbeat.mjs` remains the manual fallback.
- Footer help links to `/status`; setting `STATUS_PAGE_URL` in the app
  env after cutover redirects it here. Unset means no redirect, so this
  wiring ships before DNS moves and changes nothing publicly.
- Set `TURNSTILE_SECRET` to require Turnstile on subscribe.
