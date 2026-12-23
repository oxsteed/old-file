# Notification destinations and the support alert class (D-2740..D-2748)

2026-12-22. Live reports: the bell notification "Support ticket SLA
breached Ticket #1001" navigated to `/admin/support` and 404'd with
the unread badge stuck at 6; direct-loading the admin inbox showed
empty despite the ticket; SLA alerts looked duplicated; Activity
printed notification bodies twice; support-agent screens showed raw
translation keys.

## Root causes found

- OxSteed ships two documents. The consumer SPA (`App.jsx`) has no
  `/admin/*` routes; the admin SPA is a separate document served only
  on a real document load (`server/utils/adminSpaRoutes.js`). The
  bell, Activity, and media pages all used SPA `navigate()` for every
  destination, so all 25+ admin destination patterns 404'd from the
  consumer shell even though the admin routes exist.
- Mark-read failures were swallowed before navigating, and a list
  refresh that started before the click could land after the
  mark-read and resurrect the old unread count.
- The admin inbox loaded tickets and stats with `Promise.all` and
  cleared the list on any failure, so a stats-leg failure read as an
  empty queue. Stats were also unscoped while the list is
  region-scoped, and `resolved_today` was never returned.
- Ticket SLA and conversation SLA alerts shared one type and one
  localized title, so distinct alerts read as duplicates. The
  4-hour re-escalation also reused the first breach's idempotency
  key, so it was silently swallowed.
- Activity cards rendered the subtitle (the notification body) and
  then a detail line that fell back to the same subtitle.
- Support admin/agent pages were not in the `verify:i18n` gate list,
  Arabic plural categories beyond one/other fell back to English,
  and the workspace component had hard-coded toast/prompt text.

## Decisions

- D-2740: one shared destination contract
  (`client/src/shared/notificationDestinations.js`, generated CJS
  copy for the server). Admin destinations open with a document
  navigation, consumer destinations with SPA navigation, anything
  else is not followed. Every click surface uses it.
- D-2741: destinations are normalized at send and repaired at read.
  Absolute OxSteed URLs reduce to in-app paths; known dead legacy
  paths rewrite to living routes; external/protocol-relative/
  backslash/control/`/api/` destinations are dropped. No backfill.
- D-2742: wrong-person safety at read time. Admin destinations are
  withheld from non-admin readers and `/admin/super/*` from plain
  admins; the row stays readable and markable.
- D-2743: mark-read is awaited before opening; failure keeps the
  row unread and says so in five locales. The server returns
  `marked` plus the authoritative `unread_count`; malformed ids are
  400; wrong-person ids mark zero. The client store discards list
  fetches that started before a mutation (epoch guard), and list
  pagination compares against total rows, not unread.
- D-2744: support notifications open the exact ticket
  (`/admin/support/tickets/:id`) or conversation surface, not the
  inbox list; watchlist alerts land in the admin document.
- D-2745: Activity detail never falls back to the subtitle, and
  send-time body composition never prints the same sentence twice.
- D-2746: inbox tickets and stats settle independently; a refresh
  failure keeps the last good list. Stats carry the same region
  scope as the list and return a real `resolved_today`.
- D-2747: ticket SLA (`support_sla_breach`) and conversation SLA
  (`support_conversation_sla_breach`) are distinct types/titles in
  five locales; first-breach and re-escalation rounds have distinct
  idempotency keys, retries of a round dedupe on `delivery_key`.
- D-2748: support agent/admin pages and the conversation workspace
  are in the `verify:i18n` gate; its key resolver matches i18next
  flat-dotted lookup; Arabic support count keys carry all plural
  categories; hard-coded workspace text is localized.

## Deletions

- Per-surface destination rules in the bell (raw path passthrough),
  Activity, and media pages; the email template's second
  open-redirect rule; the verify-i18n nested-only key resolver.
- Dead recommendation destinations (`/become-helper`,
  `/tool-owner`, `/business/launch`, `/helper/profile`,
  `/tool-rentals/list`) retargeted to living routes.
- The inbox clear-on-error path and the subtitle detail fallback.

## Gate

`server/__tests__/notificationDestinations.test.js` scans every
server-emitted destination literal/template/constant/recommendation
path and fails if any does not resolve to a real consumer route or
to an admin route present in both the client manifest and the server
document allowlist. It also pins click-surface wiring, mark-read and
unread behavior, wrong-person presentation, and the support
regressions above. `npm run verify:i18n` in `client/` covers the
support surfaces.

## Support hub expansion (D-2749..D-2751, Emile agreed 2026-12-22)

- D-2749: `/support` is a real hub page (was a redirect to
  escalation). Eight areas (Money/Credit, Jobs, Food/Restaurant,
  Business, Account/Verify, Logistics/Station, Technical, Safety)
  plus a general fallback, defined once in
  `client/src/shared/supportAreas.js` with generated server copy:
  legacy category mapping, staff skills, per-priority SLA hours,
  macro category (canned_responses.category = area id), and
  escalation (area to general, general to admin SLA breach alerts).
  Ticket intake stores the area id as category and derives
  `sla_due_at` from the area SLA; the admin inbox filters by area.
- D-2750: honest staffing and waits. `GET /api/support/areas`
  reports an area staffed only when available agents carry its
  skills, general staffed only when real inbox-admitted staff
  exist, queue depth from real tickets, and a median first-reply
  wait only with at least five measured samples in seven days.
  Unstaffed areas say the general team will pick it up, or that no
  staff are online and the ticket will wait. No fake specialists,
  no invented waits.
- D-2751: hub copy in five locales under `support.hub`, page added
  to the verify:i18n gate, contract pinned in
  `server/__tests__/supportHubAreas.test.js`.
