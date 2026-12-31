# Support SLA notification repair — December 31, 2026

## Reproduced defect

The claim-SLA job runs every 15 minutes and legitimately re-alerts a case only when it remains open, unassigned and overdue, on a four-hour cadence. The conversation SLA monitor separately tracks first-response and resolution targets. The existing SQL excluded tickets already terminal before selection, but both workers could use a stale selected row if assignment, resolution or reopening occurred before dispatch. A queued generic email digest could subsequently send an alert that was no longer actionable. Synthetic PostgreSQL diagnostics reproduced initial and repeat claim alerts and conversation notices after a terminal transition. No production account, case or notification was accessed.

## Changes

- Recheck exact active claim deadline and escalation round after the recipient lookup, before notification and before marking a successfully delivered first or repeat round; retry incomplete first delivery with stable identity and preserve existing repeat idempotency. A new claim episode clears old round metadata. Filter the live aggregate socket to current case cycles.
- Recompute conversation SLA eligibility and recipient, and fence acknowledgement against assignment, business, reopen/target identity and still-pending breach kind. Preserve existing historical breach fields and do not mark stale or failed delivery as successful.
- Use a notification freshness callback only for the two support SLA types. It checks the exact current case/recipient immediately before in-app persistence/socket, attempted push provider delivery and retry, queued digest insertion, and actual real-time email dispatch after asynchronous preparation. Failed checks suppress new delivery without erasing previous channel history. A network request already handed to a provider cannot be recalled.
- Revalidate selected SLA digest rows and again before actual digest dispatch. Exclude only obsolete unsent SLA notices, preserve notification history and unrelated entries, and retain legitimate current unclaimed/assigned cases, platform staff scope, and the current reopen/assignment episode. Transient verification failures omit SLA notices for retry without blocking unrelated updates.
- No changes to production data, external email or notification preferences; no schema changes or new notification types. Existing data classification inventory remains frozen. Four separately identified hosted CI regressions are fixed on the same PR without weakening authorization, native fixtures, or test assertions.

## Verification

Synthetic and native disposable PostgreSQL tests cover already handled and concurrently resolved/claimed cases, legitimate four-hour cadence, initial/repeat retry, stale reopen/reassignment, suppressed email after in-app persistence, delayed email generation, and mixed queued digests. The original diagnostic was reproduced, then regression tests were inverted to assert prevention. Native worker suite 37/37, digest suite 4/4, notification/dispatch suite 93/93, additional compatibility suite 25 passed (one pre-existing opt-in replay test skipped); the exact integrated 12 focused suites passed 83/83. Protected hosted CI remains the final gate. No real provider calls, case updates or deployment were performed.
