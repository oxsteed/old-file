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
cd status-worker && npm test && npm run validate:config
```

Gate: tunnel-stopped drill test proves the Worker still serves honest
status when the origin is down; stale test proves Unknown, never green.
Config gate proves production bindings and Access identity are present,
preview has no production storage or identity, and no placeholder or
build-time substitution contract returns.

## Configuration and Workers Builds

`wrangler.toml` is the source of truth for non-secret configuration:
production D1/KV/R2 bindings, the `status.oxsteed.com/*` route, cron,
Access team/audience, and admin role allowlists. Production
`workers_dev = false` and `preview_urls = false`: the latter also
disables public Version URLs, which would otherwise run production
config and resources. Branch previews use only the preview-only custom
domain `status-preview.oxsteed.com` (`previews_enabled = true`,
`enabled = false`); protect that host with Cloudflare Access.

Secrets stay in Cloudflare only. Set production secrets with
`wrangler secret put STATUS_PII_KEY`, `STATUS_HEARTBEAT_SECRET`, and
`RESEND_API_KEY`; set `TURNSTILE_SECRET` only when Turnstile is enabled.
Never copy production secrets into the Previews Base configuration;
delete any existing preview base secrets. Preview builds use
`--ignore-base-config` so this file, not dashboard base state, is the
preview source of truth.

Worker Previews do not inherit production vars, bindings, or secrets.
The committed `[previews]` block is intentionally fail-closed until
isolated preview D1/KV/R2 resources exist: no storage bindings, no admin
identity, no site/from identity, and code-level refusal of mutations,
probes, scheduled work, and notifications. A preview therefore renders
honest Unknown state from memory and cannot write production data or send
real messages. Add preview storage only by pointing the same binding
names at separate preview resources and updating the config gate in the
same change.

Workers Builds settings:

- Root directory: `/status-worker`
- Build command: `npm ci`
- Production branch: `old-files-claude`
- Production deploy command: `npx wrangler deploy`
- Preview deploy command: `npx wrangler preview --ignore-base-config`
- Build watch include paths: `status-worker/*`
- Build watch exclude paths: none needed once the include path is scoped
- Build variables/secrets for config substitution: none; delete the old
  substitution build secrets after the first successful production deploy
  from the committed config proves they are unused
- Delete existing Previews Base secrets/bindings and stale preview
  deployments; preview builds ignore base config, but old previews keep
  their old code/config until deleted or rebuilt
- Wrangler is pinned in `package.json` with `package-lock.json`; do not
  use an unpinned global/latest Wrangler for deploys

Manual equivalents from this directory are `npx wrangler deploy` for
production and `npx wrangler preview --ignore-base-config` for the
current branch preview.
Deploy and Cloudflare account changes remain Emile domain. After a
production deploy, verify page, API, badge, subscribe, admin, light,
dark, mobile, RTL, and forced stale banner before announcing changes.

## Rollback

Re-add the status route to `oxsteed-v2` and restore the Tunnel DNS record
for `status.oxsteed.com`. Record exact record values at cutover time, not
from memory. Old in-app page stays deployable until cutover soaks 14 days.

## Cost

Expected $0 to $5 per month excluding SMS volume. SMS is built (below)
but stays honestly unconfigured until Twilio secrets exist; no number
purchase happens in code. Set a Cloudflare billing alert. Watch the
watcher with one external ping independent of Cloudflare, alerting
Emile if status itself goes dark.

## Probe and admin configuration

- Admin fails closed until `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set;
  the Worker validates the Cloudflare Access JWT signature and audience.
  Header-only identity is never trusted in production. Production
  workers.dev and Version URLs are off; branch previews use the
  preview-only custom domain and preview admin identity is empty, so
  preview admin fails closed.
- HTTP probes with defaults: web, API, support, plus the app's safe
  read-only probe signals at `/api/health/probes/{payments,credit,verify,
  search-maps,database}` (status-only payloads; unconfigured subsystems
  report Unknown, never green). `PROBE_*_URL` env overrides any default.
- Probe honesty: payments degrades on broken Stripe key shape (see
  `docs/stripe-restricted-key-readiness.md`), verify degrades while the
  money-tier workflow is unset, search-maps accepts AWS Location or
  Google, and database claims cache only when Redis is configured and
  answering. Heartbeats prove heartbeat components only; the Worker
  refuses beats for web, API, or payments.
- Heartbeat components (email-sms, uploads, jobs, logistics): the app
  sends automatically from the worker-owner replica when
  `STATUS_HEARTBEAT_SECRET` and `STATUS_URL` are set in the app env
  (server/services/statusHeartbeat.js); only configured subsystems beat.
  `node status-worker/scripts/heartbeat.mjs` remains the manual fallback.
- Footer help links to `/status`; setting `STATUS_PAGE_URL` in the app
  env after cutover redirects it here. Unset means no redirect, so this
  wiring ships before DNS moves and changes nothing publicly.
- Set `TURNSTILE_SECRET` to require Turnstile on subscribe.
- SMS subscribe (D-2800/D-2801): set Worker secrets
  `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and
  `TWILIO_MESSAGING_SERVICE_SID` (or `TWILIO_FROM_NUMBER`). Until then
  the snapshot reports `channels.sms: false`, the page hides the text
  option, and the API refuses SMS subscribe with 503. Double opt-in is
  a hashed 6-digit code (15-minute expiry, attempt cap); phone numbers
  are AES-GCM encrypted with a blind index like email. Every text
  carries STOP plus a signed delete link; inbound STOP at
  `POST /api/sms/inbound` is Twilio-signature verified before it
  deletes anything. Point the Twilio number/messaging-service inbound
  webhook at that URL when enabling. E.164 only; a bare national
  number is refused rather than guessed.
- Probe vantages (D-2802/D-2803): the Cloudflare edge vantage always
  exists. External nodes exist only when registered in the reviewed
  `STATUS_PROBE_VANTAGES` var (JSON array of `{id,label,region}`) and
  reporting signed measurements to `POST /api/probe-report` with
  `STATUS_PROBE_SECRET` (see `scripts/probe-report.mjs`). No Haiti or
  diaspora card appears before a real node there reports. A registered
  vantage with no report in 3 minutes shows Unknown/stale. Component
  state aggregates fresh vantages: failing majority is major, failing
  minority is partial, unknown never votes.
- Admin remainder (D-2804): `/admin` loads one overview (components,
  vantages, soak, channel honesty, subscriber counts with no export,
  audit and notification logs), picks incidents from the real list,
  confirms or dismisses auto-drafts with human words, cancels
  maintenance, and edits degraded thresholds with a second admin.
  Lifecycle templates ship in five locales.
- Soak and retention (D-2805/D-2806): the seven-day probe soak is
  evaluated from real daily rollups per component and listed with
  blockers in admin and the public snapshot; cutover readiness is
  never rounded up. Scheduled runs prune raw samples after 35 days
  and daily rollups after 400 days; audit and notification logs stay.
- Break-glass: if Cloudflare Access is unavailable, admin stays locked
  by design (no header-only fallback). Recovery is Emile's Cloudflare
  account recovery plus re-issuing Access policy; test it before
  cutover, not during an outage. A second admin in
  `STATUS_ADMIN_COMMANDERS` is required before threshold changes can
  complete (two-person rule).
