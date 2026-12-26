# Status remainder: SMS, probe vantages, admin, soak (2026-12-22)

Long-term system: the independent Cloudflare status Worker
(`status-worker/`, spec `~/workspace/status-page-spec.md`) is the one
public truth. This batch builds the spec remainder that was feasible
without a vendor purchase, Coolify change, DNS change, or deploy:
SMS notifications, measured probe vantages, the admin remainder, and
the seven-day soak evaluator. Quality/long-term prioritized over speed.
No merge, no deploy; PR to `backup` only.

Base: `origin/backup` `afa0b89ef`. Branch
`feat/status-remainder-2026-12-22`.

## What was missing (inventory, firsthand)

- SMS: subscribe was email-only; no phone channel, no STOP handling.
- Vantages: one unnamed edge probe; no registry, no external reports,
  no partial-outage aggregation, no probe-location wording per card.
- Admin: no overview, incidents updated by typing a raw ID from
  memory, auto-drafts could never be confirmed or dismissed, no
  threshold UI (backend existed), no maintenance cancel, no audit or
  notification log view, no templates.
- Soak: the spec's seven-day probe soak had no evaluator; raw samples
  and rollups were never pruned.

## Decisions (flippable)

- D-2800: SMS rides the same subscriber record as email (channel,
  encrypted phone, blind index, component and maintenance
  preferences). Provider is the existing Twilio account shape called
  from the Worker. No purchase in code: without Worker secrets the
  channel reports unconfigured, the UI hides it, the API refuses 503.
- D-2801: SMS double opt-in is a hashed 6-digit code, 15-minute
  expiry, five-attempt cap. E.164 only; a bare national number is
  refused rather than guessed. Every text carries STOP plus a signed
  delete link; inbound STOP is Twilio-signature verified.
- D-2802: a vantage exists only when registered in the reviewed
  `STATUS_PROBE_VANTAGES` config and actually reporting signed
  measurements (`scripts/probe-report.mjs`). No region card is
  inferred from user geography; Haiti waits for a real node.
- D-2803: component state aggregates fresh vantage votes each cron
  minute: failing majority major, failing minority partial, degraded
  anywhere degraded, unknown never votes. Flap damping still applies
  to the aggregate. Heartbeat components keep heartbeat proof only.
- D-2804: admin is one overview endpoint plus draft confirm/dismiss
  (human words required to publish), maintenance cancel, threshold
  editing with a second admin, audit/notification visibility, and
  five-locale lifecycle templates. Subscriber counts only; no export
  endpoint exists by design.
- D-2805: soak readiness is evaluated from real daily rollups: every
  component needs checks on at least seven distinct days with no
  missing day in the window. Blockers are listed in admin and the
  public snapshot; readiness is never rounded up or backfilled.
- D-2806: retention runs in the scheduled handler: raw samples expire
  after 35 days, daily rollups after 400 days (13 months). Audit and
  notification logs are kept.
- D-2807: channel honesty is data: the snapshot carries
  `channels: {email, sms}` configured booleans (no secrets), and the
  page offers only channels that can complete (orderable-only).
- D-2808: probe location is plain language per component card
  (heartbeat, or the named vantages that voted).

## Deletions

- Manual incident-ID typing in admin (replaced by the real list).
- Email-only subscribe assumption in UI, notify, and unsubscribe.
- The unnamed single-vantage scope wording ("edge probes" becomes
  "measured probe vantages").
- Unbounded sample/rollup growth (retention prune).

## Gates

- `status-worker` tests (CI client-build job runs them plus
  `validate:config`): SMS opt-in/STOP signature, unconfigured refusal,
  vantage registry fail-closed, aggregation majority/minority, stale
  vantage unknown, soak blockers, retention prune, admin overview and
  draft lifecycle, five-locale parity, manual-ID deletion pin.
- Config gate pins `STATUS_PROBE_VANTAGES` in production (`[]`, edge
  only) and preview (empty, fail-closed).

## Still Emile domain / not done here

- Twilio number or messaging service purchase and Worker secrets
  (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
  `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_FROM_NUMBER`), inbound
  webhook pointing at `/api/sms/inbound`, and A2P/10DLC registration
  if the number needs it. SMS cost is metered per message.
- A real external probe node (for example in Haiti) plus registering
  it in `STATUS_PROBE_VANTAGES` and setting `STATUS_PROBE_SECRET`.
- Second admin in `STATUS_ADMIN_COMMANDERS` so threshold changes can
  complete the two-person rule; Access break-glass rehearsal.
- The seven-day soak itself (time, not code), cutover DNS, deploy,
  and the external watcher ping.
- R2 postmortem/export wiring and audit export schedule remain as
  before; postmortem URL linking already works.
