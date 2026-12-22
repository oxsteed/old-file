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

Expected $0 to $5 per month excluding SMS. SMS notifications are phase 2.
Set a Cloudflare billing alert. Watch the watcher with one external ping
independent of Cloudflare, alerting Emile if status itself goes dark.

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
