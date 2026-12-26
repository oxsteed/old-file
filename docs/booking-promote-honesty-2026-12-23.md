# Booking status and Promote section honesty (D-3070..D-3071)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: shared async honest state (D-2480, D-2970) on the public
  booking status page and the Promote page. Silent secondary reads
  fail named through the shared `SectionLoadError` notice
  (`common.sectionLoadFailed` and `common.retry`, already present in
  en, es, fr, ht, and ar; no new locale keys), retry reruns the exact
  fetch, stale rows stay visible under the warning, and no failed
  read renders as an empty section, a false zero, a missing sponsor,
  charge, receipt, checklist, callback, photo, ticket, business, or
  open calendar day. The Promote tracking beacon post is
  fire-and-forget and unchanged, as are clipboard and local-storage
  fallbacks.
- Deletions: silent catches on the booking page participant summary,
  checklist, site actions, support tickets, callbacks, site photos,
  feedback, sponsor preview, sponsor charges, and sponsor receipt,
  plus the post-mutation refresh reads that wiped stale checklist,
  feedback, photos, and tickets; the receipt read that showed
  nothing on a generic failure; Promote calendar appointments,
  featured-placement request status, campaign performance stale
  clearing, performance stale clearing, and helper profile and
  business list reads that defaulted to absent or empty. Raw server
  English error text no longer reaches the user on either page; the
  featured-placement failure renders its translated string only.
- Gate: one appended test at the end of
  `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-read class on both pages, the named section errors, the
  false-empty guards, the blocked action while placement state is
  unknown, and the translated-only error rule. Run
  `node --test scripts/asyncHonestState.test.mjs` from `client/`,
  the growth instrumentation check, and exact-head CI green before
  merge to `backup`.

## Decisions (flippable)

- D-3070: booking status secondary reads (summary, checklist,
  actions, tickets, callbacks, photos, feedback, receipt, sponsor
  preview, sponsor charges, sponsor receipt) warn with exact retry
  and keep stale rows; empty notes for actions, callbacks, photos,
  and support suppress while their section is in error, the summary
  and checklist sections render on error instead of hiding, and the
  arrival-instructions none note suppresses while the summary read
  is unknown. A 403 `receipt_not_shared` stays a true not-shared
  state, not a load failure; every other receipt failure warns.
  Post-mutation refresh failures keep the stale list under the
  warning instead of wiping it after a successful write.
- D-3071: Promote calendar, performance, featured-placement status,
  campaign performance, helper profile, and business list reads warn
  with exact retry and keep stale rows; slot summary and open-day
  cards render only after a successful calendar load, so a failure
  never claims seven wide-open days; the readiness score suppresses
  while profile state is unknown and never loaded; featured
  placement requesting stays disabled while existing request state
  is unknown, so a duplicate request cannot start blind. A forbidden
  performance response still clears stale rows and shows its own
  message, since access itself is gone.
