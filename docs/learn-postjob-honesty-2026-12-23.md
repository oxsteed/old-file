# Learn and Post Job section honesty (D-3020..D-3022)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: shared async honest state (D-2480, D-2970) on the Learn
  page and the Post Job page. Silent secondary reads fail named
  through the shared `SectionLoadError` notice
  (`common.sectionLoadFailed` and `common.retry`, already present in
  en, es, fr, ht, and ar; no new locale keys), retry reruns the exact
  fetch, stale rows stay visible under the warning, and no failed
  read renders as an empty section, a false zero, a missing
  enrollment, badge, link, assignment, check-in, skill, helper, or
  draft. Clipboard, analytics, view tracking, draft delete cleanup,
  and other fire-and-forget writes are out of scope and unchanged.
- Deletions: silent catches on Learn guide stats, guide catalog,
  product link overrides, badges, programs, enrollments, server
  completions, and in-house tool matches; the mentor profile
  sub-read that defaulted to no profile; practice detail, result
  link, first-assignment, and mentor check-in reads that defaulted
  to empty or null; Post Job skill lookup, preferred-helper lookup,
  location geocode, booking prefill, and server draft reads that
  defaulted to empty or absent. Raw server English error text no
  longer reaches the user on either page; translated fallback
  strings render instead.
- Gate: one appended test in
  `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-read class on both pages, the named section errors, the
  false-empty guards, the blocked actions while state is unknown,
  and the translated-only error rule. Run
  `cd client && npm run test:async-honest-state`, the growth
  instrumentation check, and exact-head CI green before merge to
  `backup`.

## Decisions (flippable)

- D-3020: Learn catalog, stats, product links, completions, badges,
  programs, enrollments, and in-house matches warn with retry and
  keep stale or local state visible; the programs section renders
  on error instead of hiding, and enroll and re-enroll stay
  disabled while enrollment state is unknown, so a duplicate
  enrollment cannot start blind.
- D-3021: per-item Learn reads (practice detail, result links,
  first assignment, mentor check-ins, mentor profile) warn at the
  item and keep stale rows; an unknown assignment never offers to
  open a new one, and mentor profile saving stays disabled while
  the existing profile could not be read, so a blank form cannot
  overwrite it.
- D-3022: Post Job skill and helper lookups, geocode, booking
  prefill, and server draft reads warn with exact retry and keep
  typed or stale state; the pulled-from-booking banner renders
  only after a prefill actually applied, and server draft autosave
  stays off while server draft state is unknown, so an empty form
  cannot overwrite a draft that failed to load. A null draft body
  still means no draft exists and enables autosave as before.
